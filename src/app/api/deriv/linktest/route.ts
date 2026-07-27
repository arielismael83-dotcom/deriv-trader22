import { NextResponse } from "next/server";
import { botEngine } from "@/lib/bot-engine";
import { tryDerivRestAccounts } from "@/lib/deriv-browser";
import WebSocket from "ws";

export const dynamic = "force-dynamic";

interface Step { label: string; ok: boolean; detail: string; }

/** Teste la liaison complète avec Deriv à partir de la session enregistrée. */
export async function GET() {
  const steps: Step[] = [];
  const creds = botEngine.liveCreds;
  const accountId = botEngine.activeAccountId;

  if (!creds) {
    return NextResponse.json({
      ok: false,
      steps: [{ label: "Session", ok: false, detail: "Aucun jeton en session — connectez-vous d'abord avec « Se connecter avec Deriv »." }]
    });
  }

  // 1) REST : comptes + solde
  try {
    const accounts = await tryDerivRestAccounts(creds.token, creds.appId);
    if (accounts && accounts.length > 0) {
      const act = accounts.find((a) => a.loginid === accountId) || accounts[0];
      steps.push({ label: "REST · comptes & solde", ok: true, detail: `OK — solde ${act.balance} ${act.currency}` });
    } else {
      steps.push({ label: "REST · comptes & solde", ok: false, detail: "Aucun compte renvoyé par Deriv." });
    }
  } catch (e) {
    steps.push({ label: "REST · comptes & solde", ok: false, detail: String(e).slice(0, 90) });
  }

  // 2) WebSocket v3 : authorize direct avec le PAT
  const wsResult = await new Promise<Step>((resolve) => {
    let done = false;
    const finish = (s: Step) => { if (!done) { done = true; clearTimeout(t); try { ws.close(); } catch { /* */ } resolve(s); } };
    const t = setTimeout(() => finish({ label: "WebSocket v3 · authorize PAT", ok: false, detail: "Aucune réponse de Deriv en 7 s (timeout)." }), 7000);
    let ws: WebSocket;
    try { ws = new WebSocket(`wss://ws.derivws.com/websockets/v3?app_id=${encodeURIComponent(creds.appId)}`); }
    catch { clearTimeout(t); resolve({ label: "WebSocket v3 · authorize PAT", ok: false, detail: "WebSocket indisponible." }); return; }
    ws.on("open", () => ws.send(JSON.stringify({ authorize: creds.token, req_id: 1 })));
    ws.on("message", (raw) => {
      try {
        const d = JSON.parse(raw.toString());
        if (d.msg_type === "authorize") {
          if (d.error) finish({ label: "WebSocket v3 · authorize PAT", ok: false, detail: `Deriv répond : « ${String((d.error as { message?: string }).message)} »` });
          else {
            const a = d.authorize as { loginid?: string; balance?: number };
            finish({ label: "WebSocket v3 · authorize PAT", ok: true, detail: `OK — compte ${a.loginid}, solde ${a.balance}` });
          }
        }
      } catch { /* */ }
    });
    ws.on("error", () => finish({ label: "WebSocket v3 · authorize PAT", ok: false, detail: "Connexion refusée par Deriv." }));
  });
  steps.push(wsResult);

  // 3) REST : échange PAT → OTP (flux officiel 2026)
  try {
    const res = await fetch(`https://api.derivws.com/trading/v1/options/accounts/${encodeURIComponent(accountId)}/otp`, {
      method: "POST",
      headers: { Authorization: `Bearer ${creds.token}`, "Deriv-App-ID": creds.appId, "Content-Type": "application/json" }
    });
    const txt = await res.text();
    if (res.ok && txt.includes("otp")) {
      steps.push({ label: "REST · obtention OTP 2026", ok: true, detail: "OTP obtenu — le flux de trading officiel est disponible." });
    } else {
      steps.push({ label: "REST · obtention OTP 2026", ok: false, detail: `${res.status} · ${txt.slice(0, 90)}` });
    }
  } catch (e) {
    steps.push({ label: "REST · obtention OTP 2026", ok: false, detail: String(e).slice(0, 90) });
  }

  // 4) Sonde le WebSocket authentifié par OTP : apprend le format d'ordre accepté
  try {
    const otpRes = await fetch(`https://api.derivws.com/trading/v1/options/accounts/${encodeURIComponent(accountId)}/otp`, {
      method: "POST",
      headers: { Authorization: `Bearer ${creds.token}`, "Deriv-App-ID": creds.appId, "Content-Type": "application/json" }
    });
    const otpJson = (await otpRes.json()) as { data?: { url?: string } };
    const url = otpJson.data?.url;
    if (!url) {
      steps.push({ label: "Sonde · WebSocket OTP", ok: false, detail: "URL OTP absente." });
    } else {
      const probe = await new Promise<string[]>((resolve) => {
        const msgs: string[] = [];
        let ws: WebSocket;
        try { ws = new WebSocket(url); } catch { resolve(["WebSocket indisponible"]); return; }
        const done = setTimeout(() => { try { ws.close(); } catch { /* */ } resolve(msgs); }, 7000);
        ws.on("open", () => {
          ws.send(JSON.stringify({ ticks: "R_100", subscribe: 1, req_id: 10 }));
          ws.send(JSON.stringify({ proposal: 1, amount: 1, basis: "stake", contract_type: "CALL", currency: "USD", duration: 5, duration_unit: "t", symbol: "R_100", req_id: 11 }));
        });
        ws.on("message", (raw) => { msgs.push(raw.toString().slice(0, 220)); if (msgs.length >= 4) { clearTimeout(done); try { ws.close(); } catch { /* */ } resolve(msgs); } });
        ws.on("error", () => { clearTimeout(done); resolve([...msgs, "WS error"]); });
      });
      steps.push({ label: "Sonde · WebSocket OTP", ok: probe.length > 0, detail: probe.join(" ‖ ").slice(0, 500) || "aucun message" });
    }
  } catch (e) {
    steps.push({ label: "Sonde · WebSocket OTP", ok: false, detail: String(e).slice(0, 90) });
  }

  return NextResponse.json({ ok: steps.every((s) => s.ok), steps });
}
