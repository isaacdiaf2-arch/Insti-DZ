import { scryptSync, timingSafeEqual } from "node:crypto";

/**
 * Server-only salted scrypt digests for reserved platform console entry and activity PIN.
 * Plaintext credentials are never stored in source code or shipped to client bundles.
 */
const VAULT_PIN_DIGEST =
  "scrypt$v1$949eaa20c8aad84ab57db0384b777349$78d44df6fc5a6e486575f5d9502d75f8530b8f5e83422cbce10ae9fcf3f0cbf0930dce16d59a9d439c106829d8b160e1efb294808e87c58d803f53f60cb28017";

const VAULT_PASSCODE_DIGEST =
  "scrypt$v1$15d52913a84fe9f9d1a6c1aed3fea570$462b9d07813b89b0e2d7213eb9c12ccafa5f1dcd728e85a5f745ca9892136df2782d23830a7216bd9d7bde6bddeef6c42f372ad5041c6053c308c4194639863e";

export function verifyScryptDigest(candidate: string, storedDigest: string): boolean {
  if (!candidate || !storedDigest) return false;
  const parts = storedDigest.split("$");
  if (parts.length !== 4 || parts[0] !== "scrypt" || parts[1] !== "v1") {
    return false;
  }
  const [, , salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  try {
    const derived = scryptSync(candidate, salt, 64, { N: 16384, r: 8, p: 1 });
    const expected = Buffer.from(expectedHex, "hex");
    if (derived.length !== expected.length) return false;
    return timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

export function verifyPlatformConsoleCredentials(identifier: string, passcode: string): boolean {
  const normalizedPin = identifier.trim();
  const pinOk = verifyScryptDigest(normalizedPin, VAULT_PIN_DIGEST);
  const passOk = verifyScryptDigest(passcode, VAULT_PASSCODE_DIGEST);
  return pinOk && passOk;
}

export function verifyPlatformActivityPin(pin: string): boolean {
  return verifyScryptDigest(pin.trim(), VAULT_PIN_DIGEST);
}
