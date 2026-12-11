/**
 * Insti AI feature configuration. The feature is OFF unless every required value is present and valid.
 * Variable NAMES are documented in .env.example; real values live only in the deployment secret store.
 */
import { createPrivateKey } from "node:crypto";

export type AiConfig = {
  serviceUrl: string;
  privateKeyPem: string;
  issuer: string;
  audience: string;
  tokenTtlSeconds: number;
  requestTimeoutMs: number;
};

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** Returns null (feature unavailable) on ANY missing or invalid setting. Never throws, never logs values. */
export function getAiConfig(env: Record<string, string | undefined> = process.env): AiConfig | null {
  try {
    if (env.AI_ENABLED?.trim().toLowerCase() !== "true") return null;
    const rawUrl = env.AI_SERVICE_URL?.trim();
    const rawKey = env.AI_TOKEN_PRIVATE_KEY?.trim();
    if (!rawUrl || !rawKey) return null;

    const url = new URL(rawUrl);
    const secure = url.protocol === "https:";
    const loopback = url.protocol === "http:" && LOOPBACK.has(url.hostname);
    if (!secure && !loopback) return null; // no cleartext to a remote host
    if (url.username || url.password || url.search || url.hash) return null;

    const privateKeyPem = rawKey.replace(/\\n/g, "\n");
    if (createPrivateKey(privateKeyPem).asymmetricKeyType !== "ed25519") return null;

    return {
      serviceUrl: url.origin + url.pathname.replace(/\/+$/, ""),
      privateKeyPem,
      issuer: env.AI_TOKEN_ISSUER?.trim() || "insti-dz",
      audience: env.AI_TOKEN_AUDIENCE?.trim() || "insti-ai",
      tokenTtlSeconds: 180,
      requestTimeoutMs: 28_000,
    };
  } catch {
    return null;
  }
}
