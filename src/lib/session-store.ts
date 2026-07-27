/**
 * session-store.ts - Chiffrement AES-256-GCM des jetons de session Deriv.
 * Permet de persister la connexion (compte + jeton + App ID + mode) dans
 * PostgreSQL sans jamais stocker le jeton en clair.
 */

import { createCipheriv, createDecipheriv, randomBytes } from "crypto";

const RAW_KEY = process.env.ENCRYPTION_KEY || "DerivTraderScheme2026SecretKeyAES256Key32B";
const KEY = Buffer.from(RAW_KEY.slice(0, 32).padEnd(32, "0"), "utf8");

export function encryptToken(plain: string): string {
  try {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", KEY, iv);
    const enc = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
    return `${iv.toString("base64")}.${enc.toString("base64")}.${cipher.getAuthTag().toString("base64")}`;
  } catch {
    return "";
  }
}

export function decryptToken(payload: string): string | null {
  try {
    const [ivB, dataB, tagB] = payload.split(".");
    if (!ivB || !dataB || !tagB) return null;
    const decipher = createDecipheriv("aes-256-gcm", KEY, Buffer.from(ivB, "base64"));
    decipher.setAuthTag(Buffer.from(tagB, "base64"));
    return Buffer.concat([decipher.update(Buffer.from(dataB, "base64")), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
}
