/**
 * deriv-browser.ts - Connexion DIRECTE à Deriv depuis le navigateur de l'utilisateur.
 * Contourne les restrictions réseau de l'hébergeur : le navigateur ouvre lui-même
 * le WebSocket vers wss://ws.derivws.com, authentifie le token et récupère les
 * vrais comptes + soldes. Le token ne quitte jamais le navigateur.
 */

export interface DerivLiveAccount {
  loginid: string;
  currency: string;
  balance: number;
  is_virtual: boolean;
  validated?: boolean; // true = jeton PAT accepté par Deriv (solde non fourni par cette API)
}

export interface DerivAuthResult {
  accounts: DerivLiveAccount[] | null;
  error: string | null;
  errorCode: string | null;
  attempts?: { label: string; ok: boolean; detail: string }[];
}

/**
 * Nettoie un jeton copié-collé : supprime espaces, retours à la ligne,
 * guillemets et un éventuel préfixe "Bearer" — causes n°1 des "token invalide".
 */
export function sanitizeDerivToken(raw: string): string {
  let t = raw.trim().replace(/^["'`]+|["'`]+$/g, "");
  t = t.replace(/\s+/g, "");
  if (/^bearer/i.test(t)) t = t.replace(/^bearer/i, "");
  return t;
}

/** Reconnaît les jetons PAT quelle que soit la casse (PAT…, pat_…, Pat-…). */
export const isPatToken = (t: string): boolean => /^pat[\-_]?/i.test(t);

const EMPTY: DerivAuthResult = { accounts: null, error: null, errorCode: null };

/** Interprète la réponse REST v2 (forme souple, car la structure exacte peut varier). */
export function mapRestAccounts(json: unknown): DerivLiveAccount[] | null {
  const payload = (json as { data?: unknown })?.data ?? json;
  const obj = payload as Record<string, unknown>;
  const arr = Array.isArray(payload)
    ? (payload as Record<string, unknown>[])
    : Array.isArray(obj?.accounts)
      ? (obj.accounts as Record<string, unknown>[])
      : null;
  if (!arr || arr.length === 0) return null;
  const mapped = arr
    .map((a) => {
      const loginid = String(a.loginid || a.id || a.account_id || a.login_id || "");
      const upper = loginid.toUpperCase();
      return {
        loginid,
        currency: String(a.currency || "USD"),
        balance: Number(a.balance ?? a.amount ?? 0) || 0,
        is_virtual:
          a.is_virtual === true || a.is_virtual === 1 || a.type === "demo" ||
          upper.startsWith("VR") || upper.startsWith("DOT")
      };
    })
    .filter((a) => a.loginid.length > 0);
  return mapped.length > 0 ? mapped : null;
}

/**
 * Nouvelle méthode 2026 pour les jetons PAT : appel REST direct
 * GET /trading/v1/options/accounts avec le Bearer PAT.
 * Fonctionne dans le navigateur ET côté serveur (fetch natif).
 */
export async function tryDerivRestAccounts(tokenRaw: string, appId = "1089", accountId = ""): Promise<DerivLiveAccount[] | null> {
  const token = sanitizeDerivToken(tokenRaw);
  if (!token) return null;
  // 1) Liste des comptes (si l'endpoint existe pour ce jeton)
  try {
    const res = await fetch("https://api.derivws.com/trading/v1/options/accounts", {
      headers: { Authorization: `Bearer ${token}`, "Deriv-App-ID": appId }
    });
    if (res.ok) {
      const json = await res.json();
      const mapped = mapRestAccounts(json);
      if (mapped) return mapped.map((m) => ({ ...m, validated: true }));
    }
  } catch {
    /* on tente la suite */
  }

  // 2) Validation via l'endpoint OTP officiel 2026 (prouve que le jeton PAT est accepté)
  if (accountId) {
    try {
      const otpRes = await fetch(
        `https://api.derivws.com/trading/v1/options/accounts/${encodeURIComponent(accountId)}/otp`,
        {
          method: "POST",
          headers: { Authorization: `Bearer ${token}`, "Deriv-App-ID": appId, "Content-Type": "application/json" }
        }
      );
      if (otpRes.ok) {
        const j = (await otpRes.json().catch(() => null)) as { data?: { url?: string } } | null;
        const url = j?.data?.url || "";
        const isVirtual = url.includes("/demo") ? true : url.includes("/real") ? false : true;
        return [{ loginid: accountId, currency: "USD", balance: 0, is_virtual: isVirtual, validated: true }];
      }
    } catch {
      /* jeton probablement refusé */
    }
  }
  return null;
}

export async function authorizeDerivInBrowser(token: string, appId = "1089", accountId = ""): Promise<DerivAuthResult> {
  if (!token || token.startsWith("SIM_")) return EMPTY;

  // Jetons PAT v2 (2026) : priorité à la nouvelle route REST officielle
  if (isPatToken(token)) {
    const rest = await tryDerivRestAccounts(token, appId, accountId);
    if (rest && rest.length > 0) return { accounts: rest, error: null, errorCode: null };
  }

  return new Promise<DerivAuthResult>((resolve) => {
    let settled = false;
    let ws: WebSocket | null = null;

    const finish = (r: DerivAuthResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { ws?.close(); } catch { /* ignoré */ }
      resolve(r);
    };

    const timer = setTimeout(
      () => finish({ ...EMPTY, error: "Délai dépassé (8 s).", errorCode: "TIMEOUT" }),
      8000
    );

    try {
      ws = new WebSocket(`wss://ws.derivws.com/websockets/v3?app_id=${appId}`);
    } catch {
      clearTimeout(timer);
      resolve({ ...EMPTY, error: "WebSocket non disponible dans ce navigateur.", errorCode: "NOWS" });
      return;
    }

    ws.onopen = () => {
      try {
        ws?.send(JSON.stringify({ authorize: token, req_id: 1 }));
      } catch {
        finish({ ...EMPTY, error: "Envoi impossible vers Deriv.", errorCode: "SEND" });
      }
    };

    ws.onmessage = (ev) => {
      try {
        const data = JSON.parse(String(ev.data));
        if (data.msg_type === "authorize" && data.authorize) {
          const a = data.authorize;
          const list: DerivLiveAccount[] = Array.isArray(a.account_list)
            ? a.account_list.map((x: { loginid: string; currency?: string; is_virtual?: boolean }) => ({
                loginid: x.loginid,
                currency: x.currency || a.currency || "USD",
                balance: x.loginid === a.loginid ? Number(a.balance) || 0 : 0,
                is_virtual: Boolean(x.is_virtual)
              }))
            : [];
          if (list.length === 0) {
            list.push({
              loginid: a.loginid,
              currency: a.currency || "USD",
              balance: Number(a.balance) || 0,
              is_virtual: Boolean(a.is_virtual)
            });
          }
          finish({ accounts: list, error: null, errorCode: null });
        } else if (data.error) {
          finish({ ...EMPTY, error: data.error.message || "Erreur Deriv.", errorCode: data.error.code || null });
        }
      } catch {
        /* message ignoré */
      }
    };

    ws.onerror = () => finish({ ...EMPTY, error: "Connexion à Deriv impossible depuis ce navigateur.", errorCode: "NET" });
  });
}

/** Traduit les codes d'erreur Deriv en messages français actionnables. */
export function friendlyDerivError(code: string | null, msg: string | null): string {
  if (code === "InvalidToken") {
    return "⚠ Deriv refuse ce jeton (« token invalide »). Supprimez l'ancien, recréez-le sur app.deriv.com/account/api-token, cochez les 3 cases, puis copiez le code COMPLET d'un seul coup (il ne s'affiche qu'une seule fois !).";
  }
  if (code === "TIMEOUT" || code === "NET") {
    return "⚠ Connexion à Deriv impossible pour l'instant. Vérifiez votre internet puis cliquez à nouveau sur Synchroniser.";
  }
  if (code === "PermissionDenied" || code === "MissingScope") {
    return "⚠ Ce jeton n'a pas les droits suffisants. Recréez-le en cochant TOUTES les cases (Transactions, Gestion de compte, Informations sur l'application).";
  }
  return `⚠ Deriv a répondu : ${msg || "erreur inconnue"}.`;
}
