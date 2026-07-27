import { NextRequest, NextResponse } from "next/server";
import { botEngine } from "@/lib/bot-engine";
import { db } from "@/db";
import { eq } from "drizzle-orm";
import { accounts } from "@/db/schema";

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    botEngine.updateRiskConfig(body);
    if (body.execution_mode === "LIVE" || body.execution_mode === "SIM") {
      botEngine.executionMode = body.execution_mode;
      const active = botEngine.getActiveAccount();
      if (active) {
        void db.update(accounts).set({ executionMode: body.execution_mode }).where(eq(accounts.derivAccountId, active.account_id)).catch(() => { /* */ });
      }
      botEngine.addLog(
        body.execution_mode === "LIVE" ? "WARN" : "INFO",
        body.execution_mode === "LIVE"
          ? "⚠️ MODE RÉEL ACTIVÉ : les prochains ordres seront exécutés sur votre compte Deriv."
          : "Mode Simulation réactivé : aucun ordre réel ne sera envoyé.",
        "RISK"
      );
    }
    return NextResponse.json({ status: "success", message: "Configuration du risque mise à jour et appliquée immédiatement." });
  } catch (error: any) {
    return NextResponse.json({ status: "error", message: error.message }, { status: 400 });
  }
}
