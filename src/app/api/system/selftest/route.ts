import { NextResponse } from "next/server";
import { db } from "@/db";
import { sql } from "drizzle-orm";
import { botEngine } from "@/lib/bot-engine";
import WebSocket from "ws";

export const dynamic = "force-dynamic";

interface Check { id: string; label: string; ok: boolean; detail: string; }

/** Diagnostic complet de l'état du bot : moteur, flux, base, API Deriv. */
export async function GET() {
  const checks: Check[] = [];

  // 1. Base de données
  try {
    await db.execute(sql`select 1`);
    checks.push({ id: "db", label: "Base de données PostgreSQL", ok: true, detail: "connexion OK" });
  } catch (e) {
    checks.push({ id: "db", label: "Base de données PostgreSQL", ok: false, detail: String(e).slice(0, 80) });
  }

  // 2. Moteur de trading
  checks.push({
    id: "engine",
    label: "Moteur de décision",
    ok: true,
    detail: `${botEngine.symbolsList.length} marchés · mode ${botEngine.executionMode} · ${botEngine.tradeHistory.length} trade(s) en historique`
  });

  // 3. Flux de prix en direct
  checks.push({
    id: "feed",
    label: "Flux de prix Deriv EN DIRECT",
    ok: botEngine.liveFeed,
    detail: botEngine.liveFeed ? "ticks réels reçus" : "aucun tick récent (repli simulé)"
  });

  // 4. Identifiants de session (Mode Réel)
  checks.push({
    id: "creds",
    label: "Jeton de trading en session",
    ok: Boolean(botEngine.liveCreds),
    detail: botEngine.liveCreds ? `présent · App ID ${botEngine.liveCreds.appId}` : "absent — connectez-vous avec votre jeton"
  });

  // 5. File d'ordres bloqués
  checks.push({
    id: "queue",
    label: "Ordres en attente",
    ok: botEngine.liveQueue.length === 0,
    detail: botEngine.liveQueue.length === 0 ? "aucun ordre bloqué" : `${botEngine.liveQueue.length} ordre(s) en attente`
  });

  // 6. Connectivité WebSocket Deriv (endpoint public v2)
  const wsOk = await new Promise<boolean>((resolve) => {
    let done = false;
    const finish = (v: boolean) => { if (!done) { done = true; clearTimeout(t); try { ws.close(); } catch { /* */ } resolve(v); } };
    const t = setTimeout(() => finish(false), 5000);
    let ws: WebSocket;
    try { ws = new WebSocket("wss://api.derivws.com/trading/v1/options/ws/public"); }
    catch { clearTimeout(t); resolve(false); return; }
    ws.on("open", () => {
      ws.send(JSON.stringify({ ticks: "R_100", subscribe: 1 }));
    });
    ws.on("message", (raw) => {
      try {
        const d = JSON.parse(raw.toString());
        if (d.msg_type === "tick") finish(true);
      } catch { /* */ }
    });
    ws.on("error", () => finish(false));
  });
  checks.push({ id: "deriv", label: "Serveurs Deriv joignables", ok: wsOk, detail: wsOk ? "tick reçu en < 5 s" : "Deriv injoignable depuis ce serveur" });

  const allOk = checks.every((c) => c.ok);
  return NextResponse.json({ ok: allOk, checks, generated_at: new Date().toISOString() });
}
