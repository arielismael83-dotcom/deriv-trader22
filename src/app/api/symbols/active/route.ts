import { NextResponse } from "next/server";
import { botEngine } from "@/lib/bot-engine";

export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json({
    symbols: botEngine.symbolsList,
    count: botEngine.symbolsList.length
  });
}
