import { NextResponse } from "next/server";
import { botEngine } from "@/lib/bot-engine";

export async function POST() {
  const msg = botEngine.releaseKillSwitch();
  return NextResponse.json({ status: "active", message: msg });
}
