import { NextRequest, NextResponse } from "next/server";
import { botEngine } from "@/lib/bot-engine";

export const dynamic = "force-dynamic";

/** Enregistre le résultat d'un ordre RÉEL exécuté sur Deriv. */
export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { uuid, result, profit, payout, contract_id, error, nocharge } = body as {
      uuid: string; result: "WIN" | "LOSS"; profit: number; payout: number; contract_id?: string; error?: string; nocharge?: boolean;
    };
    const applied = botEngine.applyLiveResult(uuid, { result, profit, payout, contract_id, error, noCharge: Boolean(nocharge) });
    if (!applied) return NextResponse.json({ status: "not_found" }, { status: 404 });
    return NextResponse.json({ status: "success" });
  } catch (e) {
    return NextResponse.json({ status: "error", message: String(e) }, { status: 400 });
  }
}
