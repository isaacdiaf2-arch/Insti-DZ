/**
 * Data minimisation towards the AI provider.
 *  - emails / phones  -> numbered placeholders, restored locally on the way back
 *  - secrets          -> removed and NEVER restored
 */
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
// 8-11 digits (optionally +country / separators); not part of a longer token such as a UUID
const PHONE = /(?<![\w-])(?:\+\d{1,3}[\s.-]?|0)\d(?:[\s.-]?\d){7,10}(?![\w-])/g;
const SECRETS: RegExp[] = [
  /\bBearer\s+[A-Za-z0-9._~+/=-]{10,}/gi,
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, // JWT
  /\bsk-[A-Za-z0-9_-]{16,}/g,
  /\bghp_[A-Za-z0-9]{20,}/g,
  /\bpostgres(?:ql)?:\/\/[^\s"']+/gi,
  /\b(?:password|passwd|pwd|mot de passe|secret|token|api[_-]?key)\s*[:=]\s*\S+/gi,
];
const SECRET_PLACEHOLDER = "[REDACTED]";
const SECRET_KEYS = /^(password|password_hash|passwd|secret|token|access_token|refresh_token|api_key|apikey|authorization|totp_secret|backup_codes)$/i;

export class PiiMap {
  private byValue = new Map<string, string>();
  private byToken = new Map<string, string>();
  private counters = { EMAIL: 0, PHONE: 0 };

  private tokenFor(kind: "EMAIL" | "PHONE", value: string): string {
    const key = `${kind}:${value}`;
    let tok = this.byValue.get(key);
    if (!tok) {
      tok = `[${kind}_${++this.counters[kind]}]`;
      this.byValue.set(key, tok);
      this.byToken.set(tok, value);
    }
    return tok;
  }

  redact(text: string): string {
    let out = text;
    for (const re of SECRETS) out = out.replace(re, SECRET_PLACEHOLDER);
    out = out.replace(EMAIL, (m) => this.tokenFor("EMAIL", m));
    out = out.replace(PHONE, (m) => this.tokenFor("PHONE", m));
    return out;
  }

  /** Restores only email/phone placeholders. Secrets are gone for good. */
  restore(text: string): string {
    return text.replace(/\[(?:EMAIL|PHONE)_\d+\]/g, (t) => this.byToken.get(t) ?? t);
  }

  /** Redacts every string inside a JSON-like value and drops secret-named keys. */
  redactDeep<T>(value: T): T {
    if (typeof value === "string") return this.redact(value) as T;
    if (Array.isArray(value)) return value.map((v) => this.redactDeep(v)) as T;
    if (value && typeof value === "object") {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
        out[k] = SECRET_KEYS.test(k) ? SECRET_PLACEHOLDER : this.redactDeep(v);
      }
      return out as T;
    }
    return value;
  }

  restoreDeep<T>(value: T): T {
    if (typeof value === "string") return this.restore(value) as T;
    if (Array.isArray(value)) return value.map((v) => this.restoreDeep(v)) as T;
    if (value && typeof value === "object") {
      return Object.fromEntries(
        Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, this.restoreDeep(v)]),
      ) as T;
    }
    return value;
  }
}
