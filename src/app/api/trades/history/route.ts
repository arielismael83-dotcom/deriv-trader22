import { NextResponse } from "next/server";
import { botEngine } from "@/lib/bot-engine";

export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json({
    trades: botEngine.tradeHistory,
    total_count: botEngine.tradeHistory.length
  });
}
