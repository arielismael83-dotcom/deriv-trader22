import { NextResponse } from "next/server";
import { botEngine } from "@/lib/bot-engine";

export async function POST() {
  botEngine.stopBot();
  return NextResponse.json({ status: "success", message: "Bot mis en pause avec succès." });
}
