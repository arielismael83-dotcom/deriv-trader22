import { NextRequest, NextResponse } from "next/server";
import { botEngine } from "@/lib/bot-engine";
import type { DerivLiveAccount } from "@/lib/deriv-browser";

export const dynamic = "force-dynamic";

/**
 * Reçoit les comptes RÉELS authentifiés directement dans le navigateur de
 * l'utilisateur (le token ne transite jamais par le serveur) et les enregistre
 * dans le moteur avec leurs vrais soldes.
 */
export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const accounts = body.accounts as DerivLiveAccount[];
    if (!Array.isArray(accounts) || accounts.length === 0) {
      return NextResponse.json({ status: "error", message: "Aucun compte fourni." }, { status: 400 });
    }
    botEngine.registerLiveAccounts(accounts, body.preferred as "virtual" | "real" | undefined);
    return NextResponse.json({ status: "success", message: "Comptes réels Deriv enregistrés." });
  } catch (e) {
    return NextResponse.json({ status: "error", message: String(e) }, { status: 400 });
  }
}
