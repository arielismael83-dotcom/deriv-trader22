import { NextRequest, NextResponse } from "next/server";
import { botEngine } from "@/lib/bot-engine";
import { fetchDerivAccounts } from "@/lib/deriv-live";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const params: Record<string, string> = {};

  searchParams.forEach((val, key) => {
    params[key] = val;
  });

  if (Object.keys(params).length === 0) {
    params["acct1"] = "VRTC9876543";
    params["token1"] = "sim_token_virtual_2026";
    params["cur1"] = "USD";
    params["acct2"] = "CR1234567";
    params["token2"] = "sim_token_real_2026";
    params["cur2"] = "USD";
  }

  // Si un vrai Token API v2 est fourni, tentative de synchronisation réelle côté serveur.
  const providedToken = (params["token1"] || "").trim();
  if (providedToken && !providedToken.startsWith("SIM_")) {
    const appId = params["app_id"] || "1089";
    const result = await fetchDerivAccounts(providedToken, appId, params["acct1"] || "");
    if (result.accounts && result.accounts.length > 0) {
      botEngine.registerLiveAccounts(result.accounts, params["type1"] as "virtual" | "real" | undefined);
      botEngine.setLiveCreds(providedToken, appId);
      return NextResponse.json({
        status: "success",
        live: true,
        accounts: result.accounts.map((l) => ({ loginid: l.loginid, balance: l.balance, currency: l.currency, is_virtual: l.is_virtual })),
        message: "Vrais comptes Deriv synchronisés depuis l'API officielle."
      });
    }
    // Repli en mode miroir, avec le message d'erreur EXACT renvoyé par Deriv
    botEngine.processOAuthCallback(params);
    return NextResponse.json({
      status: "success",
      live: false,
      error: result.error,
      error_code: result.errorCode,
      attempts: result.attempts,
      message: "Synchronisation réelle impossible : compte connecté en mode miroir."
    });
  }

  botEngine.processOAuthCallback(params);
  return NextResponse.json({ status: "success", live: false, message: "Comptes Deriv synchronisés (mode découverte)." });
}
