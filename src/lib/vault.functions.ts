import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

/**
 * Reserved platform console entry point.
 * Credentials are verified strictly against salted scrypt digests on the server;
 * no plaintext password or PIN ever exists in source code or client bundles.
 */
export const openReservedConsole = createServerFn({ method: "POST" })
  .inputValidator((data: unknown) =>
    z
      .object({
        identifier: z.string().trim().min(1).max(255),
        passcode: z.string().min(1).max(255),
      })
      .parse(data),
  )
  .handler(async ({ data }) => {
    const { randomUUID } = await import("node:crypto");
    const { getServiceDb } = await import("@/server/db/adapter");
    const { authService } = await import("@/server/auth/auth.service");
    const { authRepository } = await import("@/server/auth/auth.repository");
    const { hashPassword } = await import("@/server/auth/crypto");
    const { verifyPlatformConsoleCredentials } = await import("@/server/auth/platform-vault.server");
    const { applyServerSessionCookie, getClientMeta } = await import("@/lib/auth-session.server");
    const {
      countFailedLoginAttemptsSafe,
      LOGIN_LOCKOUT_MINUTES,
      MAX_LOGIN_ATTEMPTS,
      recordServerLoginAttempt,
    } = await import("@/lib/rate-limit.functions");

    const db = await getServiceDb();
    const attemptKey = `vault:${data.identifier.trim().toLowerCase()}`;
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

    const credentialsValid = verifyPlatformConsoleCredentials(data.identifier, data.passcode);
    if (!credentialsValid) {
      await Promise.all([
        recordServerLoginAttempt(db, attemptKey, false).catch(() => {}),
        recordServerLoginAttempt(db, globalAttemptKey, false).catch(() => {}),
      ]);
      return {
        ok: false as const,
        requiresTotp: false as const,
        challengeToken: null,
        accessToken: null,
      };
    }

    await recordServerLoginAttempt(db, attemptKey, true).catch(() => {});

    const configuredEmail = (
      process.env["SDZ_VAULT_EMAIL"] ||
      process.env["PLATFORM_OWNER_EMAIL"] ||
      ""
    )
      .trim()
      .toLowerCase();

    let userId: string | undefined;

    if (configuredEmail) {
      const { data: existingByEmail } = await db
        .from("profiles")
        .select("id")
        .ilike("email", configuredEmail)
        .maybeSingle();
      userId = existingByEmail?.id as string | undefined;
    }

    if (!userId) {
      const { data: existingAdminRole } = await db
        .from("user_roles")
        .select("user_id")
        .eq("role", "platform_admin")
        .limit(1)
        .maybeSingle();

      if (existingAdminRole?.user_id) {
        const { data: existingAdminProfile } = await db
          .from("profiles")
          .select("id")
          .eq("id", existingAdminRole.user_id)
          .maybeSingle();
        userId = existingAdminProfile?.id as string | undefined;
      }
    }

    const repo = authRepository(db);
    const passwordHash = hashPassword(data.passcode);

    if (!userId) {
      const fallbackEmail = configuredEmail || "platform.console@instidz.dz";
      const { data: byFallback } = await db
        .from("profiles")
        .select("id")
        .ilike("email", fallbackEmail)
        .maybeSingle();

      if (byFallback?.id) {
        userId = byFallback.id as string;
      } else {
        const createdId = randomUUID();
        await repo.createProfile({
          id: createdId,
          email: fallbackEmail,
          first_name: "مدير",
          last_name: "المنصة",
          password_hash: passwordHash,
        });
        userId = createdId;
      }
    } else {
      await repo.updatePasswordHash(userId, passwordHash).catch(() => {});
    }

    await db
      .from("user_roles")
      .upsert({ user_id: userId, role: "platform_admin" }, { onConflict: "user_id,role" });

    const authResult = await authService(db).issueSessionOrChallengeForUser(userId, getClientMeta());
    if (!authResult.requiresTotp && authResult.token) {
      applyServerSessionCookie(authResult.token);
    }

    return {
      ok: true as const,
      requiresTotp: authResult.requiresTotp,
      challengeToken: authResult.challengeToken,
      accessToken: authResult.token,
      refreshToken: "",
    };
  });
