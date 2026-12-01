import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { isDemoUserId } from "@/lib/demo.shared";

/**
 * 2FA / TOTP implementation for administrative accounts.
 * Uses RFC 6238 TOTP with AES-256-GCM encrypted secret storage and HMAC-SHA256 hashed backup codes.
 */

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

function isMissingRpcErr(err: { code?: string; message?: string } | null | undefined): boolean {
  if (!err) return false;
  return err.code === "42883" || /does not exist/i.test(String(err.message ?? ""));
}

function base32Encode(bytes: Uint8Array): string {
  let bits = 0;
  let value = 0;
  let output = "";
  for (const b of bytes) {
    value = (value << 8) | b;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return output;
}

export function base32Decode(input: string): Uint8Array {
  const cleaned = input.replace(/=+$/, "").toUpperCase();
  let bits = 0;
  let value = 0;
  const output: number[] = [];
  for (const c of cleaned) {
    const idx = BASE32_ALPHABET.indexOf(c);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      output.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return new Uint8Array(output);
}

async function hmacSha1(key: Uint8Array, message: Uint8Array): Promise<Uint8Array> {
  const cryptoKey = await crypto.subtle.importKey(
    "raw",
    key as BufferSource,
    { name: "HMAC", hash: "SHA-1" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", cryptoKey, message as BufferSource);
  return new Uint8Array(sig);
}

export async function generateTotpForStep(secret: Uint8Array, timeStep: number): Promise<string> {
  const buffer = new ArrayBuffer(8);
  const view = new DataView(buffer);
  view.setUint32(0, Math.floor(timeStep / 2 ** 32));
  view.setUint32(4, timeStep >>> 0);

  const hmac = await hmacSha1(secret, new Uint8Array(buffer));
  const offset = hmac[hmac.length - 1] & 0x0f;
  const binary =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  return String(binary % 1_000_000).padStart(6, "0");
}

export async function matchesTotpWindow(
  secretBase32: string,
  code: string,
  nowSec = Math.floor(Date.now() / 1000),
): Promise<boolean> {
  const normalized = code.replace(/\s+/g, "");
  if (!/^\d{6}$/.test(normalized)) return false;
  const secret = base32Decode(secretBase32);
  if (secret.length === 0) return false;
  const currentStep = Math.floor(nowSec / 30);
  for (const offset of [-1, 0, 1]) {
    const expected = await generateTotpForStep(secret, currentStep + offset);
    if (expected === normalized) return true;
  }
  return false;
}

function generateBackupCodes(): string[] {
  const codes: string[] = [];
  for (let i = 0; i < 8; i++) {
    const bytes = crypto.getRandomValues(new Uint8Array(4));
    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
    codes.push(hex);
  }
  return codes;
}

async function requireAdminForTotp(context: {
  supabase: any;
  userId: string;
}): Promise<"platform_admin" | "institution_admin"> {
  const { data } = await context.supabase
    .from("user_roles")
    .select("id")
    .eq("user_id", context.userId)
    .eq("role", "platform_admin")
    .maybeSingle();
  if (data) return "platform_admin";

  const { data: instAdmin } = await context.supabase
    .from("user_roles")
    .select("id")
    .eq("user_id", context.userId)
    .eq("role", "institution_admin")
    .maybeSingle();
  if (instAdmin) return "institution_admin";

  throw new Error("غير مسموح: هذه الميزة للحسابات الإدارية فقط.");
}

async function getTotpRecord(supabaseAdmin: any, userId: string) {
  let { data: profile, error } = supabaseAdmin?.drizzle
    ? await supabaseAdmin.rpc("auth_get_totp_record", { _user_id: userId })
    : await supabaseAdmin
        .from("profiles")
        .select("totp_secret, totp_enabled, totp_backup_codes")
        .eq("id", userId)
        .maybeSingle();

  if (isMissingRpcErr(error)) {
    ({ data: profile, error } = await supabaseAdmin
      .from("profiles")
      .select("totp_secret, totp_enabled, totp_backup_codes")
      .eq("id", userId)
      .maybeSingle());
  }
  if (error) throw new Error(error.message);
  return profile as {
    totp_secret?: string | null;
    totp_enabled?: boolean | null;
    totp_backup_codes?: string[] | null;
  } | null;
}

async function enforceTotpRateLimit(db: any, scopeKey: string) {
  const {
    countFailedLoginAttemptsSafe,
    LOGIN_LOCKOUT_MINUTES,
    MAX_LOGIN_ATTEMPTS,
  } = await import("@/lib/rate-limit.functions");
  const since = new Date(Date.now() - LOGIN_LOCKOUT_MINUTES * 60 * 1000).toISOString();
  let failedCount = 0;
  try {
    failedCount = await countFailedLoginAttemptsSafe(db, scopeKey, since);
  } catch {
    throw new Error("تعذر التحقق من حد محاولات المصادقة مؤقتًا. حاول بعد قليل.");
  }
  if (failedCount >= MAX_LOGIN_ATTEMPTS) {
    throw new Error("تم تجاوز الحد المسموح من المحاولات الفاشلة. حاول بعد 60 ثانية.");
  }
}

/** Step 1: Generate a new TOTP secret, store AES-256-GCM encrypted in DB, and return URI once for local authenticator setup. */
export const enrollTotp = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    if (isDemoUserId(context.userId)) {
      throw new Error("غير مسموح: لا يمكن تفعيل المصادقة الثنائية للحسابات التجريبية.");
    }
    await requireAdminForTotp(context as any);
    const [{ supabaseAdmin }, { encryptSensitiveValue, getAuthSecret }] = await Promise.all([
      import("@/integrations/supabase/client.server"),
      import("@/server/auth/crypto"),
    ]);

    const existing = await getTotpRecord(supabaseAdmin, context.userId);
    if (existing?.totp_enabled) {
      throw new Error("المصادقة الثنائية مفعّلة بالفعل. عطّلها أولًا قبل إعادة التهيئة.");
    }

    const authSecret = getAuthSecret();
    const secretBytes = crypto.getRandomValues(new Uint8Array(20));
    const secret = base32Encode(secretBytes);
    const encryptedSecret = encryptSensitiveValue(secret, authSecret);

    const { data: profile } = await context.supabase
      .from("profiles")
      .select("email, first_name, last_name")
      .eq("id", context.userId)
      .maybeSingle();

    const accountLabel = profile?.email ?? context.userId;
    const label = encodeURIComponent(`Insti DZ:${accountLabel}`);
    const issuer = encodeURIComponent("Insti DZ");
    const uri = `otpauth://totp/${label}?secret=${secret}&issuer=${issuer}&digits=6&period=30`;

    let { error } = (supabaseAdmin as any)?.drizzle
      ? await (supabaseAdmin as any).rpc("auth_set_totp_secret", {
          _user_id: context.userId,
          _totp_secret: encryptedSecret,
        })
      : await supabaseAdmin
          .from("profiles")
          .update({ totp_secret: encryptedSecret, totp_enabled: false })
          .eq("id", context.userId);
    if (isMissingRpcErr(error)) {
      ({ error } = await supabaseAdmin
        .from("profiles")
        .update({ totp_secret: encryptedSecret, totp_enabled: false })
        .eq("id", context.userId));
    }
    if (error) throw new Error(error.message);

    return { secret, uri };
  });

/** Step 2: Verify a TOTP code to confirm enrollment and enable 2FA with hashed backup codes. */
export const confirmTotpEnrollment = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) =>
    z
      .object({
        code: z
          .string()
          .transform((v) => v.replace(/\s+/g, ""))
          .pipe(z.string().regex(/^\d{6}$/, "أدخل رمز التحقق المكوّن من 6 أرقام.")),
      })
      .parse(data),
  )
  .handler(async ({ data, context }) => {
    if (isDemoUserId(context.userId)) {
      throw new Error("غير مسموح: لا يمكن تفعيل المصادقة الثنائية للحسابات التجريبية.");
    }
    const actorRole = await requireAdminForTotp(context as any);
    const [
      { supabaseAdmin },
      { decryptSensitiveValue, getAuthSecret, hashBackupCode },
      { recordServerLoginAttempt },
    ] = await Promise.all([
      import("@/integrations/supabase/client.server"),
      import("@/server/auth/crypto"),
      import("@/lib/rate-limit.functions"),
    ]);

    const rateKey = `totp-enroll:${context.userId}`;
    await enforceTotpRateLimit(supabaseAdmin, rateKey);

    const authSecret = getAuthSecret();
    const profile = await getTotpRecord(supabaseAdmin, context.userId);

    if (!profile?.totp_secret) throw new Error("لم يبدأ تسجيل المصادقة الثنائية بعد.");
    if (profile.totp_enabled) throw new Error("المصادقة الثنائية مفعّلة بالفعل.");

    let decryptedSecret: string;
    try {
      decryptedSecret = decryptSensitiveValue(profile.totp_secret, authSecret);
    } catch {
      throw new Error(
        "تعذر قراءة مفتاح الإعداد الحالي. اضغط على «إعادة توليد المفتاح» ثم أعد مسح الرمز.",
      );
    }

    if (!(await matchesTotpWindow(decryptedSecret, data.code))) {
      await recordServerLoginAttempt(supabaseAdmin, rateKey, false);
      throw new Error("رمز التحقق غير صحيح. تأكد من وقت جهازك وأدخل أحدث رمز من تطبيق المصادقة.");
    }

    await recordServerLoginAttempt(supabaseAdmin, rateKey, true);
    const backupCodes = generateBackupCodes();
    const hashedBackupCodes = backupCodes.map((c) => hashBackupCode(c, authSecret));

    if ((supabaseAdmin as any)?.drizzle) {
      let { error: enableErr } = await (supabaseAdmin as any).rpc("auth_enable_totp", {
        _user_id: context.userId,
        _backup_codes: hashedBackupCodes,
      });
      if (isMissingRpcErr(enableErr)) {
        ({ error: enableErr } = await supabaseAdmin
          .from("profiles")
          .update({ totp_enabled: true, totp_backup_codes: hashedBackupCodes })
          .eq("id", context.userId));
      }
      if (enableErr) throw new Error(enableErr.message);
    } else {
      const { error: enableErr } = await supabaseAdmin
        .from("profiles")
        .update({ totp_enabled: true, totp_backup_codes: hashedBackupCodes })
        .eq("id", context.userId);
      if (enableErr) throw new Error(enableErr.message);
    }

    await supabaseAdmin.from("audit_logs").insert({
      actor_id: context.userId,
      actor_role: actorRole,
      action: "2fa.enabled",
      resource: "profiles",
      resource_id: context.userId,
      result: "success",
      metadata: {} as never,
    });

    return { backupCodes };
  });

/** Verify a TOTP code for an already authenticated administrative session (e.g. step-up confirmation). */
export const verifyTotp = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) =>
    z
      .object({
        code: z
          .string()
          .transform((v) => v.replace(/\s+/g, ""))
          .pipe(z.string().min(6).max(16)),
      })
      .parse(data),
  )
  .handler(async ({ data, context }) => {
    const [{ supabaseAdmin }, { verifyTotpOrBackupCode }, { recordServerLoginAttempt }] =
      await Promise.all([
        import("@/integrations/supabase/client.server"),
        import("@/lib/totp.server"),
        import("@/lib/rate-limit.functions"),
      ]);
    const rateKey = `totp-stepup:${context.userId}`;
    await enforceTotpRateLimit(supabaseAdmin, rateKey);

    const res = await verifyTotpOrBackupCode(supabaseAdmin, context.userId, data.code);
    if (res.required && !res.verified) {
      await recordServerLoginAttempt(supabaseAdmin, rateKey, false);
    } else {
      await recordServerLoginAttempt(supabaseAdmin, rateKey, true);
    }
    return res;
  });

/** Check if the current user has 2FA enabled. */
export const checkTotpStatus = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { data: profile, error } = await context.supabase
      .from("profiles")
      .select("totp_enabled")
      .eq("id", context.userId)
      .maybeSingle();
    if (error) throw new Error(error.message);
    return { enabled: profile?.totp_enabled === true };
  });

/** Disable 2FA (requires a valid TOTP code or backup code). */
export const disableTotp = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) =>
    z
      .object({
        code: z
          .string()
          .transform((v) => v.replace(/\s+/g, ""))
          .pipe(z.string().min(6).max(16)),
      })
      .parse(data),
  )
  .handler(async ({ data, context }) => {
    if (isDemoUserId(context.userId)) {
      throw new Error("غير مسموح للحسابات التجريبية.");
    }
    const actorRole = await requireAdminForTotp(context as any);
    const [{ supabaseAdmin }, { verifyTotpOrBackupCode }, { recordServerLoginAttempt }] =
      await Promise.all([
        import("@/integrations/supabase/client.server"),
        import("@/lib/totp.server"),
        import("@/lib/rate-limit.functions"),
      ]);

    const rateKey = `totp-stepup:${context.userId}`;
    await enforceTotpRateLimit(supabaseAdmin, rateKey);

    const check = await verifyTotpOrBackupCode(supabaseAdmin, context.userId, data.code);
    if (!check.required) throw new Error("المصادقة الثنائية غير مفعّلة.");
    if (!check.verified) {
      await recordServerLoginAttempt(supabaseAdmin, rateKey, false);
      throw new Error("رمز التحقق غير صحيح.");
    }
    await recordServerLoginAttempt(supabaseAdmin, rateKey, true);

    if ((supabaseAdmin as any)?.drizzle) {
      let { error: disErr } = await (supabaseAdmin as any).rpc("auth_disable_totp", {
        _user_id: context.userId,
      });
      if (isMissingRpcErr(disErr)) {
        ({ error: disErr } = await supabaseAdmin
          .from("profiles")
          .update({ totp_secret: null, totp_enabled: false, totp_backup_codes: [] })
          .eq("id", context.userId));
      }
      if (disErr) throw new Error(disErr.message);
    } else {
      const { error: disErr } = await supabaseAdmin
        .from("profiles")
        .update({ totp_secret: null, totp_enabled: false, totp_backup_codes: [] })
        .eq("id", context.userId);
      if (disErr) throw new Error(disErr.message);
    }

    await supabaseAdmin.from("audit_logs").insert({
      actor_id: context.userId,
      actor_role: actorRole,
      action: "2fa.disabled",
      resource: "profiles",
      resource_id: context.userId,
      result: "success",
      metadata: {} as never,
    });

    return { ok: true as const };
  });
