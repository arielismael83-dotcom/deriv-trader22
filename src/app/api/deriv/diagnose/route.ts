import { NextRequest, NextResponse } from "next/server";
import { fetchDerivAccounts } from "@/lib/deriv-live";
import { isPatToken, sanitizeDerivToken } from "@/lib/deriv-browser";

export const dynamic = "force-dynamic";

interface DiagTest {
  id: string;
  label: string;
  ok: boolean;
  status?: number;
  detail: string;
  explanation: string;
}

interface DiagVerdict {
  code: "OK" | "INACTIVE" | "FORMAT" | "NETWORK" | "WRONG_APP" | "UNKNOWN";
  title: string;
  detail: string;
  advice: string[];
  suggested_app_id?: string;
}

function explain(detail: string, ok: boolean): string {
  if (ok) return "Authentification réussie sur cette méthode.";
  if (/invalid application/i.test(detail)) return "LE JETON EST VALIDE mais l'App ID envoyé n'est pas celui de votre application.";
  if (/expired/i.test(detail)) return "Deriv connaît ce format mais le jeton n'est PAS actif : révoqué, ou lié à une autre application.";
  if (/format/i.test(detail)) return "Le format ne correspond pas à un jeton PAT 2026 attendu par cette API.";
  if (/invalid/i.test(detail)) return "Cette API ne reconnaît pas le jeton (normal pour un PAT 2026 sur l'ancienne API).";
  if (/required/i.test(detail)) return "Un en-tête App-ID est obligatoire pour les jetons PAT.";
  if (/réseau|network|délai|timeout/i.test(detail)) return "Aucune réponse du serveur Deriv sur cette méthode.";
  return "Réponse inattendue de Deriv.";
}

// Identifiants d'application Deriv connus (documentation + communauté)
const CANDIDATE_APP_IDS = ["1089", "10976", "16922", "21445", "24698", "33168", "10111", "33216", "1", "24", "102992", "1243680"];

function profileToken(raw: string) {
  const t = sanitizeDerivToken(raw);
  const hex = /^[0-9a-f]+$/i.test(t.replace(/^pat[\-_]?/i, ""));
  return {
    prefix: t.slice(0, 4),
    length: t.length,
    isPat: isPatToken(t),
    cleanHexAfterPrefix: hex,
    hasWhitespace: raw !== t
  };
}

async function introspect(token: string): Promise<DiagTest> {
  // RFC 7662 : introspection OAuth2 — révèle si le jeton est actif et à quelle app il est lié
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 5000);
    const res = await fetch("https://oauth.deriv.com/oauth2/introspect", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: `token=${encodeURIComponent(token)}`,
      signal: ctrl.signal
    });
    clearTimeout(timer);
    const txt = await res.text();
    let active: boolean | null = null;
    let scope = "";
    try {
      const j = JSON.parse(txt);
      active = Boolean(j.active);
      scope = String(j.scope || "");
    } catch { /* non-JSON */ }
    if (active === true) {
      return { id: "introspect", label: "Introspection OAuth2", ok: true, status: res.status, detail: `actif · scopes: ${scope || "?"}`, explanation: "Le jeton est ACTIF côté OAuth — le problème vient de l'App ID utilisé." };
    }
    return { id: "introspect", label: "Introspection OAuth2", ok: false, status: res.status, detail: txt.slice(0, 80), explanation: active === false ? "OAuth confirme : jeton INACTIF (révoqué ou expiré)." : "Endpoint d'introspection indisponible pour ce type de jeton." };
  } catch {
    return { id: "introspect", label: "Introspection OAuth2", ok: false, detail: "endpoint injoignable", explanation: "Le serveur d'introspection n'a pas répondu." };
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const rawToken = String(body.token || "");
    const accountId = String(body.account_id || "");
    const appId = String(body.app_id || "1089");
    const token = sanitizeDerivToken(rawToken);

    if (!token) {
      return NextResponse.json({ tests: [], verdict: { code: "UNKNOWN", title: "Aucun jeton fourni", detail: "", advice: ["Collez votre jeton PAT."] } });
    }

    const tests: DiagTest[] = [];

    // Test 1 : profil du jeton
    const p = profileToken(rawToken);
    tests.push({
      id: "format",
      label: "Profil du jeton",
      ok: p.isPat && p.cleanHexAfterPrefix && p.length >= 20,
      detail: `${p.prefix}… · ${p.length} caractères · ${p.isPat ? "format PAT" : "format inconnu"}${p.hasWhitespace ? " · espaces nettoyés" : ""}`,
      explanation: p.isPat ? "Format PAT 2026 reconnu." : "Ce jeton ne commence pas par PAT/pat_ — vérifiez la source."
    });

    // Tests 2-4 : REST comptes, REST OTP, WebSocket (via le moteur existant)
    const result = await fetchDerivAccounts(token, appId, accountId);
    for (const a of result.attempts || []) {
      tests.push({
        id: a.label,
        label: a.label === "REST comptes" ? "REST v2 · liste des comptes" : a.label === "REST OTP" ? "REST v2 · génération OTP" : "WebSocket historique · authorize",
        ok: a.ok,
        detail: a.detail,
        explanation: explain(a.detail, a.ok)
      });
    }

    // Test 5 : introspection OAuth2
    tests.push(await introspect(token));

    // Test 6 : si « Invalid application », scan automatique du bon App ID
    let suggestedAppId: string | null = null;
    const invalidAppSeen = (result.attempts || []).some((a) => /invalid application/i.test(a.detail));
    if (invalidAppSeen) {
      const tried: string[] = [];
      for (const cand of CANDIDATE_APP_IDS) {
        if (cand === appId) continue;
        tried.push(cand);
        try {
          const r = await fetch("https://api.derivws.com/trading/v1/options/accounts", {
            headers: { Authorization: `Bearer ${token}`, "Deriv-App-ID": cand }
          });
          if (r.ok) {
            suggestedAppId = cand;
            break;
          }
          const txt = await r.text();
          // Si l'erreur change (jeton inactif plutôt qu'app invalide), l'application existe
          if (!/invalid application/i.test(txt)) {
            suggestedAppId = cand;
            break;
          }
        } catch {
          /* candidat suivant */
        }
      }
      tests.push({
        id: "appscan",
        label: "Auto-détection de l'App ID",
        ok: Boolean(suggestedAppId),
        detail: suggestedAppId
          ? `App ID fonctionnel trouvé : ${suggestedAppId}`
          : `${tried.length} App ID connus testés : aucun n'accepte ce jeton`,
        explanation: suggestedAppId
          ? "Deriv accepte votre jeton avec cet App ID — utilisez-le !"
          : "Votre jeton est lié à une application privée : entrez son App ID dans « Paramètres avancés »."
      });
    }

    // ---- Verdict ----
    let verdict: DiagVerdict;
    if (result.accounts && result.accounts.length > 0) {
      verdict = {
        code: "OK",
        title: "JETON VALIDE — connexion possible",
        detail: `Deriv accepte ce jeton. ${result.accounts.length} compte(s) accessible(s).`,
        advice: ["Cliquez sur « Synchroniser avec TraderScheme » pour afficher votre solde réel."]
      };
    } else {
      const expiredSeen = tests.some((t) => /expired/i.test(t.detail));
      const formatSeen = tests.some((t) => /format/i.test(t.detail) && !t.ok);
      const netDown = tests.filter((t) => !t.ok).every((t) => /réseau|injoignable|délai/i.test(t.detail));

      if (invalidAppSeen) {
        verdict = suggestedAppId
          ? {
              code: "WRONG_APP",
              suggested_app_id: suggestedAppId,
              title: `LE VRAI PROBLÈME TROUVÉ : App ID ${suggestedAppId}`,
              detail: "Bonne nouvelle : votre jeton est VALIDE. Il est simplement lié à l'application " + suggestedAppId + " au lieu de 1089.",
              advice: ["Cliquez « Utiliser cet App ID » ci-dessous.", "Puis « Synchroniser avec TraderScheme » pour afficher votre solde réel."]
            }
          : {
              code: "WRONG_APP",
              title: "LE VRAI PROBLÈME : mauvais App ID",
              detail: "Votre jeton est valide mais lié à une application privée que le scan n'a pas trouvée.",
              advice: [
                "Allez sur api.deriv.com et ouvrez vos applications enregistrées.",
                "Copiez l'App ID de votre application.",
                "Collez-le dans « Paramètres avancés » puis relancez « 🩺 Tester ce jeton »."
              ]
            };
      } else if (netDown) {
        verdict = {
          code: "NETWORK",
          title: "SERVEURS DERIV INJOIGNABLES",
          detail: "Aucune méthode n'a pu contacter Deriv.",
          advice: ["Vérifiez votre connexion internet.", "Réessayez dans quelques minutes."]
        };
      } else if (expiredSeen) {
        verdict = {
          code: "INACTIVE",
          title: "LE VRAI PROBLÈME : jeton reconnu mais INACTIF",
          detail: "Deriv accepte le format pat_… mais répond « invalid or expired ». Le jeton a été révoqué, ou il est lié à une autre application que l'App ID " + appId + ".",
          advice: [
            "1. Créez un jeton NEUF sur app.deriv.com/account/api-token et ne le supprimez PAS.",
            "2. Retestez dans la minute avec « 🩺 Tester ce jeton ».",
            "3. Si ça échoue encore : ouvrez « Paramètres avancés » et entrez l'App ID de VOTRE application Deriv (visible sur api.deriv.com).",
            "4. Vérifiez sur la page du jeton qu'il est bien marqué « actif »."
          ]
        };
      } else if (formatSeen) {
        verdict = {
          code: "FORMAT",
          title: "FORMAT DE JETON NON RECONNU",
          detail: "Le jeton ne correspond pas au format PAT attendu.",
          advice: ["Recopiez le jeton en entier avec le bouton copier de Deriv.", "Vérifiez qu'il commence bien par pat_ ou PAT."]
        };
      } else {
        verdict = {
          code: "UNKNOWN",
          title: "RÉPONSE INATTENDUE DE DERIV",
          detail: "Aucune méthode n'a abouti, sans message clair.",
          advice: ["Copiez ce rapport et partagez-le : les détails bruts permettront d'identifier l'endpoint exact de votre génération de jeton."]
        };
      }
    }

    return NextResponse.json({
      attempts: result.attempts,
      tests,
      verdict,
      token_profile: p
    });
  } catch (e) {
    return NextResponse.json({
      attempts: [],
      tests: [{ id: "server", label: "Serveur", ok: false, detail: String(e), explanation: "Erreur interne du diagnostic." }],
      verdict: { code: "UNKNOWN", title: "Erreur interne", detail: String(e), advice: [] }
    });
  }
}
