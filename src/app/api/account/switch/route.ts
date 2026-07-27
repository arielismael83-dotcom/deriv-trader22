import { NextRequest, NextResponse } from "next/server";
import { botEngine } from "@/lib/bot-engine";

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const target = botEngine.switchAccount(body.account_id);
    if (!target) {
      return NextResponse.json({ status: "error", message: "Compte introuvable." }, { status: 404 });
    }
    return NextResponse.json({ status: "success", active_account: target });
  } catch (error: any) {
    return NextResponse.json({ status: "error", message: error.message }, { status: 400 });
  }
}
