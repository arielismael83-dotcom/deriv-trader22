import { NextRequest, NextResponse } from "next/server";
import { executeLiveTrade } from "@/lib/deriv-trade";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

/** Exécute un ordre RÉEL sur le compte Deriv de l'utilisateur (Mode Réel activé). */
export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { token, app_id, account_id, symbol, contract_type, stake, currency, duration, multiplier } = body as {
      token?: string; app_id?: string; account_id?: string; symbol?: string; contract_type?: string; stake?: number; currency?: string; duration?: number; multiplier?: number;
    };
    if (!token || !symbol || !contract_type) {
      return NextResponse.json({ ok: false, error: "Paramètres incomplets." }, { status: 400 });
    }
    const result = await executeLiveTrade({
      token,
      appId: app_id || "1089",
      accountId: account_id || "",
      symbol,
      contractType: (contract_type === "PUT" || contract_type === "MULTUP" || contract_type === "MULTDOWN" ? contract_type : "CALL") as "CALL" | "PUT" | "MULTUP" | "MULTDOWN",
      stake: Number(stake) || 1,
      currency: currency || "USD",
      durationTicks: Number(duration) || 5,
      multiplier: Number(multiplier) || 100
    });
    return NextResponse.json(result);
  } catch (e) {
    return NextResponse.json({ ok: false, error: String(e) }, { status: 500 });
  }
}
