import { NextRequest, NextResponse } from "next/server";
import { tryDerivRestAccounts } from "@/lib/deriv-browser";
import { botEngine } from "@/lib/bot-engine";

export const dynamic = "force-dynamic";

/** Resynchronise les soldes affichés avec les vraies valeurs du compte Deriv. */
export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const token = String(body.token || "");
    const appId = String(body.app_id || "1089");
    if (!token) return NextResponse.json({ ok: false });
    const accounts = await tryDerivRestAccounts(token, appId);
    if (!accounts || accounts.length === 0) return NextResponse.json({ ok: false });
    botEngine.setLiveCreds(token, appId);
    const updated = botEngine.updateLiveBalances(accounts);
    return NextResponse.json({
      ok: true,
      updated,
      balances: accounts.map((a) => ({ loginid: a.loginid, balance: a.balance, currency: a.currency }))
    });
  } catch (e) {
    return NextResponse.json({ ok: false, error: String(e) });
  }
}
