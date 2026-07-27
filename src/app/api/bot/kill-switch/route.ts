import { NextResponse } from "next/server";
import { botEngine } from "@/lib/bot-engine";

export async function POST() {
  const msg = botEngine.triggerKillSwitch();
  return NextResponse.json({ status: "emergency_stop", message: msg });
}
