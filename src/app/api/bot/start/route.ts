import { NextResponse } from "next/server";
import { botEngine } from "@/lib/bot-engine";

export async function POST() {
  try {
    botEngine.startBot();
    return NextResponse.json({ status: "success", message: "Bot démarré et abonné aux flux de trading 24/7." });
  } catch (error: any) {
    return NextResponse.json({ status: "error", message: error.message || "Erreur lors du démarrage du bot." }, { status: 400 });
  }
}
