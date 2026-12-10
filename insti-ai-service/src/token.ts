import { createPublicKey, verify, type KeyObject } from "node:crypto";
import { HttpError, ROLES, type Claims, type Role } from "./types.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const MAX_TOKEN_LIFETIME_S = 300; // hard ceiling: 5 minutes
const CLOCK_SKEW_S = 30;

export type VerifyOptions = { audience: string; issuer: string; now?: () => number };

/**
 * Verifies an EdDSA (Ed25519) token. The service only ever holds the PUBLIC key,
 * so it can verify tokens but can never issue one.
 */
export function loadPublicKey(pem: string): KeyObject {
  const key = createPublicKey(pem);
  if (key.asymmetricKeyType !== "ed25519") throw new Error("AI_PUBLIC_KEY must be an Ed25519 public key");
  return key;
}

const unauthorized = (why: string) => new HttpError(401, "unauthorized", why);

export function verifyToken(token: string, key: KeyObject, opts: VerifyOptions): Claims {
  const parts = typeof token === "string" ? token.split(".") : [];
  if (parts.length !== 3) throw unauthorized("malformed");
  const [h, p, s] = parts as [string, string, string];

  let header: any;
  let payload: any;
  try {
    header = JSON.parse(Buffer.from(h, "base64url").toString("utf8"));
    payload = JSON.parse(Buffer.from(p, "base64url").toString("utf8"));
  } catch {
    throw unauthorized("malformed");
  }
  if (header?.alg !== "EdDSA" || header?.typ !== "JWT") throw unauthorized("bad_alg");

  const ok = verify(null, Buffer.from(`${h}.${p}`), key, Buffer.from(s, "base64url"));
  if (!ok) throw unauthorized("bad_signature");

  const now = Math.floor((opts.now?.() ?? Date.now()) / 1000);
  const { iss, aud, sub, inst, role, sid, scopes, iat, exp } = payload ?? {};
  if (iss !== opts.issuer || aud !== opts.audience) throw unauthorized("bad_audience");
  if (!Number.isInteger(iat) || !Number.isInteger(exp)) throw unauthorized("bad_times");
  if (exp <= now) throw unauthorized("expired");
  if (iat > now + CLOCK_SKEW_S) throw unauthorized("issued_in_future");
  if (exp - iat > MAX_TOKEN_LIFETIME_S || exp <= iat) throw unauthorized("lifetime_too_long");
  if (typeof sub !== "string" || !UUID.test(sub)) throw unauthorized("bad_sub");
  if (typeof inst !== "string" || !UUID.test(inst)) throw unauthorized("bad_inst");
  if (typeof sid !== "string" || sid.length < 8 || sid.length > 128) throw unauthorized("bad_sid");
  if (!ROLES.includes(role as Role)) throw unauthorized("role_not_supported");
  if (!Array.isArray(scopes) || scopes.some((x) => typeof x !== "string")) throw unauthorized("bad_scopes");

  return { iss, aud, sub, inst, role, sid, scopes, iat, exp };
}
