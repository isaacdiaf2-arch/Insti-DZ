import { createHash, randomUUID, scryptSync, timingSafeEqual } from "node:crypto";
import type { DbClient } from "@/server/db/adapter";
import { authRepository } from "@/server/auth/auth.repository";
import { authService, type SessionClientMeta } from "@/server/auth/auth.service";
import {
  countFailedLoginAttemptsSafe,
  LOGIN_LOCKOUT_MINUTES,
  MAX_LOGIN_ATTEMPTS,
  recordServerLoginAttempt,
} from "@/lib/rate-limit.functions";

const SCRYPT_DIGEST_PATTERN = /^scrypt\$v1\$[0-9a-f]{16,}\$[0-9a-f]{128}$/i;
const PLACEHOLDER_SECRETS = new Set([
  "changeme",
  "change_me",
  "replace_me",
  "placeholder",
  "example",
  "your_pin",
  "your_passcode",
  "default",
  "test",
  "null",
  "undefined",
]);

function isPlaceholderSecret(value: string): boolean {
  const lower = value.trim().toLowerCase();
  return (
    PLACEHOLDER_SECRETS.has(lower) ||
    lower.startsWith("replace_with_") ||
    lower.startsWith("your_") ||
    (lower.startsWith("<") && lower.endsWith(">"))
  );
}

function validateConfiguredSecret(
  rawValue: string | undefined,
  opts: { envName: string; minLength: number; isDigestOnly?: boolean; env?: NodeJS.ProcessEnv },
): string {
  const trimmed = (rawValue ?? "").trim();
  const isProd = (opts.env?.NODE_ENV ?? process.env.NODE_ENV) === "production";
  const envSuffix = isProd ? " في بيئة الإنتاج" : "";

  if (!trimmed) {
    throw new Error(`إعداد الخادم ${opts.envName} مفقود${envSuffix}. تم رفض الوصول (Fail Closed).`);
  }

  if (opts.isDigestOnly || trimmed.startsWith("scrypt$v1$")) {
    if (!SCRYPT_DIGEST_PATTERN.test(trimmed)) {
      throw new Error(`صيغة ${opts.envName} المشفرة غير صالحة${envSuffix}. تم رفض الوصول (Fail Closed).`);
    }
    return trimmed;
  }

  if (trimmed.length < opts.minLength || isPlaceholderSecret(trimmed)) {
    throw new Error(`قيمة ${opts.envName} غير صالحة أو ضعيفة${envSuffix}. تم رفض الوصول (Fail Closed).`);
  }

  return trimmed;
}

/**
 * Verifies a plaintext candidate against a `scrypt$v1$<salt>$<hex>` digest using timing-safe comparison.
 */
export function verifyScryptDigest(candidate: string, storedDigest: string): boolean {
  if (!candidate || !storedDigest) return false;
  if (!SCRYPT_DIGEST_PATTERN.test(storedDigest)) {
    return false;
  }
  const parts = storedDigest.split("$");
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

function verifySecretOrDigest(candidate: string, configuredValue: string): boolean {
  const expected = configuredValue.trim();
  if (!candidate || !expected) return false;
  if (expected.startsWith("scrypt$v1$")) {
    return verifyScryptDigest(candidate, expected);
  }
  const candidateDigest = createHash("sha256").update(candidate, "utf8").digest();
  const expectedDigest = createHash("sha256").update(expected, "utf8").digest();
  return timingSafeEqual(candidateDigest, expectedDigest);
}

/**
 * Validates that Vault console credentials are explicitly configured via environment variables.
 * Never falls back to hardcoded digests or default values.
 */
export function assertVaultConsoleConfigured(env: NodeJS.ProcessEnv = process.env): {
  identifier: string;
  passcode: string;
} {
  const idDigest = (env["SDZ_VAULT_IDENTIFIER_DIGEST"] ?? "").trim();
  const identifier = idDigest
    ? validateConfiguredSecret(idDigest, {
        envName: "SDZ_VAULT_IDENTIFIER_DIGEST",
        minLength: 4,
        isDigestOnly: true,
        env,
      })
    : validateConfiguredSecret(env["SDZ_VAULT_IDENTIFIER"], {
        envName: "SDZ_VAULT_IDENTIFIER",
        minLength: 4,
        env,
      });

  const passDigest = (env["SDZ_VAULT_PASSCODE_DIGEST"] ?? "").trim();
  const passcode = passDigest
    ? validateConfiguredSecret(passDigest, {
        envName: "SDZ_VAULT_PASSCODE_DIGEST",
        minLength: 8,
        isDigestOnly: true,
        env,
      })
    : validateConfiguredSecret(env["SDZ_VAULT_PASSCODE"], {
        envName: "SDZ_VAULT_PASSCODE",
        minLength: 8,
        env,
      });

  return { identifier, passcode };
}

/**
 * Validates that the platform activity log PIN is configured via environment variables.
 * Never falls back to hardcoded digests or default values.
 */
export function assertPlatformActivityPinConfigured(env: NodeJS.ProcessEnv = process.env): string {
  const pinDigest = (env["ACTIVITY_LOG_PIN_DIGEST"] ?? "").trim();
  if (pinDigest) {
    return validateConfiguredSecret(pinDigest, {
      envName: "ACTIVITY_LOG_PIN_DIGEST",
      minLength: 4,
      isDigestOnly: true,
      env,
    });
  }
  return validateConfiguredSecret(env["ACTIVITY_LOG_PIN"], {
    envName: "ACTIVITY_LOG_PIN",
    minLength: 4,
    env,
  });
}

export function verifyPlatformConsoleCredentials(
  identifier: string,
  passcode: string,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  let configured: { identifier: string; passcode: string };
  try {
    configured = assertVaultConsoleConfigured(env);
  } catch {
    return false;
  }
  const idOk = verifySecretOrDigest(identifier.trim(), configured.identifier);
  const passOk = verifySecretOrDigest(passcode, configured.passcode);
  return idOk && passOk;
}

export function verifyPlatformActivityPin(
  pin: string,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  let configuredPin: string;
  try {
    configuredPin = assertPlatformActivityPinConfigured(env);
  } catch {
    return false;
  }
  return verifySecretOrDigest(pin.trim(), configuredPin);
}

/**
 * Unlocks the reserved platform console using strictly env-configured Vault credentials.
 * - Fails closed when Vault env vars are missing or invalid.
 * - Never mutates `profiles.password_hash`, TOTP secrets, backup codes, or existing auth credentials.
 */
export async function unlockPlatformVault(
  db: DbClient,
  input: { identifier: string; passcode: string },
  meta?: SessionClientMeta,
  env: NodeJS.ProcessEnv = process.env,
) {
  assertVaultConsoleConfigured(env);

  const normalizedIdentifier = input.identifier.trim().toLowerCase();
  const attemptKey = `vault:${normalizedIdentifier}`;
  const globalAttemptKey = "vault:global";
  const windowMs = LOGIN_LOCKOUT_MINUTES * 60 * 1000;
  const since = new Date(Date.now() - windowMs).toISOString();

  let failedCount: number;
  let globalFailedCount: number;
  try {
    [failedCount, globalFailedCount] = await Promise.all([
      countFailedLoginAttemptsSafe(db, attemptKey, since),
      countFailedLoginAttemptsSafe(db, globalAttemptKey, since),
    ]);
  } catch {
    throw new Error("تعذر التحقق من حد المحاولات مؤقتًا. حاول بعد قليل.");
  }

  if (failedCount >= MAX_LOGIN_ATTEMPTS || globalFailedCount >= MAX_LOGIN_ATTEMPTS * 3) {
    throw new Error("تم تجاوز الحد المسموح من المحاولات الفاشلة. حاول بعد قليل.");
  }

  const repo = authRepository(db);
  const credentialsValid = verifyPlatformConsoleCredentials(input.identifier, input.passcode, env);
  if (!credentialsValid) {
    await Promise.all([
      recordServerLoginAttempt(db, attemptKey, false).catch(() => {}),
      recordServerLoginAttempt(db, globalAttemptKey, false).catch(() => {}),
      repo
        .logAuthEvent({
          actor_id: null,
          institution_id: null,
          action: "vault_unlock_failed",
          resource: "platform_vault",
          result: "denied",
          metadata: { has_identifier: Boolean(normalizedIdentifier) },
        })
        .catch(() => {}),
    ]);
    return {
      ok: false as const,
      requiresTotp: false as const,
      challengeToken: null,
      accessToken: null,
    };
  }

  await recordServerLoginAttempt(db, attemptKey, true).catch(() => {});

  const configuredEmail = (env["SDZ_VAULT_EMAIL"] || env["PLATFORM_OWNER_EMAIL"] || "")
    .trim()
    .toLowerCase();

  let userId: string | undefined;

  if (configuredEmail) {
    const { data: existingByEmail, error: emailErr } = await db
      .from("profiles")
      .select("id")
      .ilike("email", configuredEmail)
      .maybeSingle();
    if (emailErr) throw new Error(emailErr.message);
    userId = existingByEmail?.id as string | undefined;
  }

  if (!userId) {
    const { data: existingAdminRole, error: roleErr } = await db
      .from("user_roles")
      .select("user_id")
      .eq("role", "platform_admin")
      .limit(1)
      .maybeSingle();
    if (roleErr) throw new Error(roleErr.message);

    if (existingAdminRole?.user_id) {
      const { data: existingAdminProfile } = await db
        .from("profiles")
        .select("id")
        .eq("id", existingAdminRole.user_id)
        .maybeSingle();
      userId = existingAdminProfile?.id as string | undefined;
    }
  }

  if (!userId) {
    if (!configuredEmail) {
      throw new Error(
        "لا يوجد حساب مدير منصة مهيأ. يرجى ضبط SDZ_VAULT_EMAIL أو PLATFORM_OWNER_EMAIL.",
      );
    }
    const createdId = randomUUID();
    await repo.createProfile({
      id: createdId,
      email: configuredEmail,
      first_name: "مدير",
      last_name: "المنصة",
      password_hash: null,
    });
    await repo.assignRole(createdId, "platform_admin");
    userId = createdId;
  } else {
    // Never update or overwrite profiles.password_hash for an existing user.
    const existingRoles = await repo.getUserRoles(userId);
    const alreadyPlatformAdmin = existingRoles.some((r: any) => r.role === "platform_admin");
    if (!alreadyPlatformAdmin) {
      await repo.assignRole(userId, "platform_admin");
    }
  }

  const authResult = await authService(db).issueSessionOrChallengeForUser(userId, meta);
  await repo
    .logAuthEvent({
      actor_id: userId,
      institution_id: authResult.user.institutionId ?? null,
      action: "vault_unlocked",
      resource: "platform_vault",
      result: "success",
      metadata: { requires_totp: authResult.requiresTotp },
    })
    .catch(() => {});

  return {
    ok: true as const,
    requiresTotp: authResult.requiresTotp,
    challengeToken: authResult.challengeToken,
    accessToken: authResult.token,
    refreshToken: "",
  };
}

/**
 * Enforces configured activity log PIN, brute-force lockout, and failed-attempt audit logging.
 */
export async function verifyActivityLogPinAccess(
  db: DbClient,
  actorId: string,
  pin: string,
  env: NodeJS.ProcessEnv = process.env,
): Promise<void> {
  assertPlatformActivityPinConfigured(env);

  const since = new Date(Date.now() - 15 * 60_000).toISOString();
  const { count } = await db
    .from("audit_logs")
    .select("id", { count: "exact", head: true })
    .eq("actor_id", actorId)
    .eq("action", "activity_pin_failed")
    .gte("created_at", since);

  if ((count ?? 0) >= 5) {
    throw new Error("محاولات كثيرة. أعد المحاولة بعد 15 دقيقة.");
  }

  if (!verifyPlatformActivityPin(pin, env)) {
    await db.from("audit_logs").insert({
      actor_id: actorId,
      actor_role: "platform_admin",
      action: "activity_pin_failed",
      resource: "activity_log",
      result: "denied",
    });
    throw new Error("رمز PIN غير صحيح.");
  }
}

