/**
 * deriv-live.ts - Connexion RÉELLE aux serveurs Deriv depuis le serveur.
 * Journalise CHAQUE tentative (REST comptes, REST OTP, WebSocket historique)
 * avec la réponse exacte de Deriv, pour un diagnostic transparent.
 */

import WebSocket from "ws";
import { isPatToken, mapRestAccounts, sanitizeDerivToken } from "./deriv-browser";
import type { DerivAuthResult, DerivLiveAccount } from "./deriv-browser";

const EMPTY: DerivAuthResult = { accounts: null, error: null, errorCode: null };

export async function fetchDerivAccounts(tokenRaw: string, appId = "1089", accountId = ""): Promise<DerivAuthResult> {
  const token = sanitizeDerivToken(tokenRaw);
  const attempts: { label: string; ok: boolean; detail: string }[] = [];
  if (!token || token.startsWith("SIM_")) return { ...EMPTY, attempts };

  const headers = { Authorization: `Bearer ${token}`, "Deriv-App-ID": appId };

  // ---- 1) REST v2 : liste des comptes ----
  if (isPatToken(token)) {
    try {
      const r = await fetch("https://api.derivws.com/trading/v1/options/accounts", { headers });
      const txt = await r.text();
      if (r.ok) {
        try {
          const m = mapRestAccounts(JSON.parse(txt));
          if (m && m.length > 0) {
            attempts.push({ label: "REST comptes", ok: true, detail: `${m.length} compte(s)` });
            return { accounts: m.map((x) => ({ ...x, validated: true })), error: null, errorCode: null, attempts };
          }
          attempts.push({ label: "REST comptes", ok: false, detail: "réponse sans comptes" });
        } catch {
          attempts.push({ label: "REST comptes", ok: false, detail: "réponse illisible" });
        }
      } else {
        attempts.push({ label: "REST comptes", ok: false, detail: `${r.status} · ${txt.slice(0, 70)}` });
      }
    } catch {
      attempts.push({ label: "REST comptes", ok: false, detail: "réseau injoignable" });
    }

    // ---- 2) REST v2 : validation OTP ----
    if (accountId) {
      try {
        const r = await fetch(
          `https://api.derivws.com/trading/v1/options/accounts/${encodeURIComponent(accountId)}/otp`,
          { method: "POST", headers: { ...headers, "Content-Type": "application/json" } }
        );
        const txt = await r.text();
        if (r.ok) {
          const j = (JSON.parse(txt) as { data?: { url?: string } }) || {};
          const url = j.data?.url || "";
          const isVirtual = url.includes("/demo") ? true : !url.includes("/real");
          attempts.push({ label: "REST OTP", ok: true, detail: "jeton accepté" });
          return {
            accounts: [{ loginid: accountId, currency: "USD", balance: 0, is_virtual: isVirtual, validated: true }],
            error: null, errorCode: null, attempts
          };
        }
        attempts.push({ label: "REST OTP", ok: false, detail: `${r.status} · ${txt.slice(0, 70)}` });
      } catch {
        attempts.push({ label: "REST OTP", ok: false, detail: "réseau injoignable" });
      }
    }
  }

  // ---- 3) WebSocket historique (anciens jetons) ----
  return new Promise<DerivAuthResult>((resolve) => {
    let settled = false;
    let ws: WebSocket | null = null;

    const finish = (r: DerivAuthResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { ws?.terminate(); } catch { /* ignoré */ }
      resolve({ ...r, attempts });
    };

    const timer = setTimeout(() => {
      attempts.push({ label: "WebSocket", ok: false, detail: "délai 7 s dépassé" });
      finish({ ...EMPTY, error: "Délai dépassé.", errorCode: "TIMEOUT" });
    }, 7000);

    try {
      ws = new WebSocket(`wss://ws.derivws.com/websockets/v3?app_id=${appId}`);
    } catch {
      attempts.push({ label: "WebSocket", ok: false, detail: "indisponible" });
      clearTimeout(timer);
      resolve({ ...EMPTY, error: "WebSocket indisponible.", errorCode: "NOWS", attempts });
      return;
    }

    ws.on("open", () => {
      try { ws?.send(JSON.stringify({ authorize: token, req_id: 1 })); }
      catch { finish({ ...EMPTY, error: "Envoi impossible.", errorCode: "SEND" }); }
    });

    ws.on("message", (raw) => {
      try {
        const data = JSON.parse(raw.toString());
        if (data.msg_type === "authorize" && data.authorize) {
          const a = data.authorize;
          const list: DerivLiveAccount[] = Array.isArray(a.account_list)
            ? a.account_list.map((x: { loginid: string; currency?: string; is_virtual?: boolean }) => ({
                loginid: x.loginid,
                currency: x.currency || a.currency || "USD",
                balance: x.loginid === a.loginid ? Number(a.balance) || 0 : 0,
                is_virtual: Boolean(x.is_virtual)
              }))
            : [];
          if (list.length === 0) {
            list.push({ loginid: a.loginid, currency: a.currency || "USD", balance: Number(a.balance) || 0, is_virtual: Boolean(a.is_virtual) });
          }
          attempts.push({ label: "WebSocket", ok: true, detail: `compte ${a.loginid}` });
          finish({ accounts: list, error: null, errorCode: null });
        } else if (data.error) {
          attempts.push({ label: "WebSocket", ok: false, detail: data.error.message || "erreur" });
          finish({ ...EMPTY, error: data.error.message || "Erreur Deriv.", errorCode: data.error.code || null });
        }
      } catch { /* ignoré */ }
    });

    ws.on("error", () => {
      attempts.push({ label: "WebSocket", ok: false, detail: "erreur de connexion" });
      finish({ ...EMPTY, error: "Connexion impossible.", errorCode: "NET" });
    });
    ws.on("close", () => finish(EMPTY));
  });
}
