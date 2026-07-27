/**
 * deriv-trade.ts - Exécution RÉELLE d'ordres sur un compte Deriv (API 2026).
 * Flux officiel vérifié : PAT → REST OTP → WebSocket authentifié (?otp=…) →
 * proposal → buy → proposal_open_contract. Les ordres passés ici apparaissent
 * dans le compte de l'utilisateur sur app.deriv.com.
 */

import WebSocket from "ws";

export interface LiveTradeParams {
  token: string;
  appId: string;
  accountId?: string;
  symbol: string;
  contractType: "CALL" | "PUT" | "MULTUP" | "MULTDOWN";
  stake: number;
  currency: string;
  durationTicks?: number;
  multiplier?: number;
}

export interface LiveTradeResult {
  ok: boolean;
  network?: boolean;
  contract_id?: string;
  buy_price?: number;
  payout?: number;
  profit?: number;
  result?: "WIN" | "LOSS";
  error?: string;
}

/** Échange le PAT contre une URL WebSocket authentifiée par OTP (jeton jetable). */
async function fetchOtpUrl(token: string, appId: string, accountId: string): Promise<string | null> {
  try {
    const res = await fetch(`https://api.derivws.com/trading/v1/options/accounts/${encodeURIComponent(accountId)}/otp`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Deriv-App-ID": appId, "Content-Type": "application/json" }
    });
    if (!res.ok) return null;
    const j = (await res.json()) as { data?: { url?: string } };
    return j.data?.url || null;
  } catch {
    return null;
  }
}

interface Pending {
  resolve: (d: Record<string, unknown>) => void;
  timer: NodeJS.Timeout;
  until: (d: Record<string, unknown>) => boolean;
  keep: boolean;
}

/** Exécute un ordre complet sur une connexion OTP fraîche. */
function runOnOtpWs(url: string, p: LiveTradeParams): Promise<LiveTradeResult> {
  const isMultiplier = p.contractType === "MULTUP" || p.contractType === "MULTDOWN";
  return new Promise<LiveTradeResult>((resolve) => {
    let settled = false;
    const pending = new Map<number, Pending>();
    let reqId = 100;
    let ws: WebSocket;

    const finish = (r: LiveTradeResult) => {
      if (settled) return;
      settled = true;
      for (const [, pend] of pending) clearTimeout(pend.timer);
      pending.clear();
      try { ws.close(); } catch { /* ignoré */ }
      resolve(r);
    };

    const send = (o: Record<string, unknown>) => {
      try { if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(o)); } catch { /* ignoré */ }
    };

    const call = (msg: Record<string, unknown>, until: (d: Record<string, unknown>) => boolean, timeoutMs: number, keep = false): Promise<Record<string, unknown>> => {
      return new Promise((resolve) => {
        const id = ++reqId;
        const timer = setTimeout(() => { pending.delete(id); resolve({ __timeout: true }); }, timeoutMs);
        pending.set(id, { resolve, timer, until, keep });
        send({ ...msg, req_id: id });
      });
    };

    const route = (d: Record<string, unknown>) => {
      const id = Number(d.req_id);
      const pend = id ? pending.get(id) : undefined;
      if (!pend) return;
      if (pend.until(d)) {
        pending.delete(id);
        clearTimeout(pend.timer);
        pend.resolve(d);
      }
    };

    try {
      ws = new WebSocket(url);
    } catch {
      resolve({ ok: false, network: true, error: "WebSocket indisponible." });
      return;
    }

    const boot = setTimeout(() => finish({ ok: false, network: true, error: "Connexion OTP sans réponse (8 s)." }), 8000);

    ws.on("open", () => {
      clearTimeout(boot);
      // Le canal est déjà authentifié par l'OTP dans l'URL
      // Champ officiel 2026 : « underlying_symbol » (et non « symbol »)
      if (isMultiplier) {
        call(
          { proposal: 1, amount: p.stake, basis: "stake", contract_type: p.contractType, currency: p.currency, multiplier: p.multiplier || 100, underlying_symbol: p.symbol },
          (d) => d.msg_type === "proposal" || Boolean(d.error), 8000
        ).then(onProposal);
      } else {
        call(
          { proposal: 1, amount: p.stake, basis: "stake", contract_type: p.contractType, currency: p.currency, duration: Math.max(1, Math.min(10, p.durationTicks || 5)), duration_unit: "t", underlying_symbol: p.symbol },
          (d) => d.msg_type === "proposal" || Boolean(d.error), 8000
        ).then(onProposal);
      }
    });

    const onProposal = (d: Record<string, unknown>) => {
      if (d.__timeout) return finish({ ok: false, network: true, error: "Cotation sans réponse." });
      if (d.error) return finish({ ok: false, network: false, error: `Deriv : ${String((d.error as { message?: string }).message)}` });
      const proposal = d.proposal as { id: string; ask_price: number };
      const askPrice = Number(proposal.ask_price) || p.stake;
      call({ buy: proposal.id, price: askPrice }, (x) => x.msg_type === "buy" || Boolean(x.error), 8000).then(onBuy(askPrice));
    };

    const onBuy = (askPrice: number) => (d: Record<string, unknown>) => {
      if (d.__timeout) return finish({ ok: false, network: true, error: "Achat sans réponse." });
      if (d.error) return finish({ ok: false, network: false, error: `Deriv : ${String((d.error as { message?: string }).message)}` });
      const contractId = String((d.buy as { contract_id: string }).contract_id);

      if (isMultiplier) {
        new Promise<Record<string, unknown>>((res2) => {
          setTimeout(() => call({ sell: contractId, price: 0 }, (x) => x.msg_type === "sell" || Boolean(x.error), 15000).then(res2), Math.max(1, p.durationTicks || 5) * 1000);
        }).then((sell) => {
          if (sell.__timeout) return finish({ ok: false, network: true, error: "Revente sans réponse." });
          if (sell.error) return finish({ ok: false, network: false, error: `Deriv : ${String((sell.error as { message?: string }).message)}` });
          const soldFor = Number((sell.sell as { sold_for?: number }).sold_for) || 0;
          const profit = Number((soldFor - askPrice).toFixed(2));
          finish({ ok: true, contract_id: contractId, buy_price: askPrice, payout: soldFor, profit, result: profit >= 0 ? "WIN" : "LOSS" });
        });
        return;
      }

      call(
        { proposal_open_contract: 1, contract_id: contractId, subscribe: 1 },
        (x) => (x.msg_type === "proposal_open_contract" && Boolean((x.proposal_open_contract as { is_sold?: number }).is_sold)) || Boolean(x.error),
        30000,
        true
      ).then((poc) => {
        if (poc.__timeout) return finish({ ok: false, network: true, error: "Dénouement sans réponse (30 s)." });
        if (poc.error) return finish({ ok: false, network: false, error: `Deriv : ${String((poc.error as { message?: string }).message)}` });
        const c = poc.proposal_open_contract as { profit: number; payout: number };
        const profit = Number(c.profit) || 0;
        finish({ ok: true, contract_id: contractId, buy_price: askPrice, payout: Number(c.payout) || 0, profit, result: profit >= 0 ? "WIN" : "LOSS" });
      });
    };

    ws.on("message", (raw) => {
      try { route(JSON.parse(raw.toString())); } catch { /* ignoré */ }
    });
    ws.on("error", () => finish({ ok: false, network: true, error: "Connexion Deriv interrompue." }));
    ws.on("close", () => { if (!settled) finish({ ok: false, network: true, error: "Connexion Deriv fermée." }); });
  });
}

export async function executeLiveTrade(p: LiveTradeParams): Promise<LiveTradeResult> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const url = p.accountId ? await fetchOtpUrl(p.token, p.appId, p.accountId) : null;
    if (!url) {
      if (attempt === 0) { await new Promise((r) => setTimeout(r, 1200)); continue; }
      return { ok: false, network: false, error: "OTP refusé par Deriv — vérifiez le jeton et l'App ID." };
    }
    const result = await runOnOtpWs(url, p);
    if (result.network && attempt === 0) { await new Promise((r) => setTimeout(r, 1000)); continue; }
    return result;
  }
  return { ok: false, network: true, error: "Exécution impossible après 2 tentatives." };
}
