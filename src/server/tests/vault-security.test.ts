import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { randomBytes, scryptSync } from "node:crypto";
import { describe, it, expect } from "vitest";
import {
  assertPlatformActivityPinConfigured,
  assertVaultConsoleConfigured,
  unlockPlatformVault,
  verifyActivityLogPinAccess,
  verifyPlatformActivityPin,
  verifyPlatformConsoleCredentials,
} from "../auth/platform-vault.server";
import { authService } from "../auth/auth.service";
import {
  decryptSensitiveValue,
  encryptSensitiveValue,
  hashPassword,
  verifyPassword,
  verifySessionToken,
  verifyTotpChallengeToken,
} from "../auth/crypto";
import { assertActivityLogPinConfigured } from "../../lib/activity-log.functions";

function createVaultTestDb(seed?: {
  profiles?: Array<Record<string, any>>;
  user_roles?: Array<Record<string, any>>;
  audit_logs?: Array<Record<string, any>>;
  user_sessions?: Array<Record<string, any>>;
  login_attempts?: Array<Record<string, any>>;
}) {
  const store: Record<string, Array<Record<string, any>>> = {
    profiles: seed?.profiles ? [...seed.profiles] : [],
    user_roles: seed?.user_roles ? [...seed.user_roles] : [],
    audit_logs: seed?.audit_logs ? [...seed.audit_logs] : [],
    user_sessions: seed?.user_sessions ? [...seed.user_sessions] : [],
    login_attempts: seed?.login_attempts ? [...seed.login_attempts] : [],
    institutions: [],
  };

  function makeChain(table: string) {
    const filters: Array<(row: Record<string, any>) => boolean> = [];
    let pendingInsert: Array<Record<string, any>> | null = null;
    let pendingUpdate: Record<string, any> | null = null;
    let pendingUpsert: Array<Record<string, any>> | null = null;
    let upsertConflict: string | null = null;
    let countExact = false;
    let headOnly = false;
    let limitCount: number | null = null;

    const applyFilters = () =>
      (store[table] ?? []).filter((row) => filters.every((fn) => fn(row)));

    const execute = async (): Promise<any> => {
      store[table] = store[table] ?? [];

      if (pendingInsert) {
        const inserted = pendingInsert.map((item) => ({
          id: crypto.randomUUID(),
          created_at: new Date().toISOString(),
          ...item,
        }));
        store[table].push(...inserted);
        return { data: inserted.length === 1 ? inserted[0] : inserted, error: null };
      }

      if (pendingUpsert) {
        const conflictCols = (upsertConflict ?? "id").split(",").map((c) => c.trim());
        for (const item of pendingUpsert) {
          const existing = store[table].find((r) =>
            conflictCols.every((c) => r[c] === item[c]),
          );
          if (existing) {
            Object.assign(existing, item);
          } else {
            store[table].push({ id: crypto.randomUUID(), ...item });
          }
        }
        return { data: pendingUpsert[0], error: null };
      }

      if (pendingUpdate) {
        const matched = applyFilters();
        for (const row of matched) {
          Object.assign(row, pendingUpdate);
        }
        return { data: matched[0] ?? null, error: null };
      }

      let rows = applyFilters();
      const total = rows.length;
      if (limitCount !== null) rows = rows.slice(0, limitCount);
      return {
        data: headOnly ? null : rows,
        error: null,
        count: countExact ? total : rows.length,
      };
    };

    const chain: any = {
      select: (_cols?: string, opts?: { count?: string; head?: boolean }) => {
        if (opts?.count === "exact") countExact = true;
        if (opts?.head) headOnly = true;
        return chain;
      },
      insert: (payload: any) => {
        pendingInsert = Array.isArray(payload) ? payload : [payload];
        return chain;
      },
      update: (payload: Record<string, any>) => {
        pendingUpdate = payload;
        return chain;
      },
      upsert: (payload: any, opts?: { onConflict?: string }) => {
        pendingUpsert = Array.isArray(payload) ? payload : [payload];
        upsertConflict = opts?.onConflict ?? null;
        return chain;
      },
      eq: (col: string, val: any) => {
        filters.push((r) => r[col] === val);
        return chain;
      },
      ilike: (col: string, val: string) => {
        const needle = String(val).toLowerCase();
        filters.push((r) => String(r[col] ?? "").toLowerCase() === needle);
        return chain;
      },
      gte: (col: string, val: string) => {
        filters.push((r) => String(r[col] ?? "") >= String(val));
        return chain;
      },
      limit: (n: number) => {
        limitCount = n;
        return chain;
      },
      single: async () => {
        const res = await execute();
        const row = Array.isArray(res.data) ? (res.data[0] ?? null) : res.data;
        return { data: row, error: row ? null : { message: "not found" } };
      },
      maybeSingle: async () => {
        const res = await execute();
        const row = Array.isArray(res.data) ? (res.data[0] ?? null) : res.data;
        return { data: row, error: null };
      },
      then: (resolveFn: any, rejectFn: any) => execute().then(resolveFn, rejectFn),
    };

    return chain;
  }

  return {
    store,
    from: (table: string) => makeChain(table),
    rpc: async (fnName: string, args: Record<string, any>) => {
      if (fnName === "count_recent_failed_logins") {
        const key = String(args._identifier ?? "").trim().toLowerCase();
        const since = String(args._since ?? "");
        const count = (store.login_attempts ?? []).filter(
          (r) => r.identifier === key && r.success === false && String(r.created_at) >= since,
        ).length;
        return { data: count, error: null };
      }
      return { data: null, error: { code: "42883", message: "function does not exist" } };
    },
  } as any;
}

describe("Item 0.2 — Platform Vault & Activity PIN Security Hardening", () => {
  const TEST_AUTH_SECRET = "instidz-vault-test-auth-secret-32chars-min-2026";

  function makeScryptDigest(secret: string): string {
    const salt = randomBytes(16).toString("hex");
    const derived = scryptSync(secret, salt, 64, { N: 16384, r: 8, p: 1 }).toString("hex");
    return `scrypt$v1$${salt}$${derived}`;
  }

  it("never mutates profiles.password_hash or TOTP secrets when unlocking Vault", async () => {
    const prevAuthSecret = process.env.AUTH_SECRET;
    process.env.AUTH_SECRET = TEST_AUTH_SECRET;

    try {
      const adminId = "aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa";
      const realPassword = "OwnerRealPassword#2026";
      const originalHash = hashPassword(realPassword);
      const totpSecret = "JBSWY3DPEHPK3PXP";
      const encryptedTotp = encryptSensitiveValue(totpSecret, TEST_AUTH_SECRET);

      const db = createVaultTestDb({
        profiles: [
          {
            id: adminId,
            email: "owner@instidz.dz",
            first_name: "مدير",
            last_name: "المنصة",
            institution_id: null,
            password_hash: originalHash,
            totp_enabled: false,
            totp_secret: encryptedTotp,
          },
        ],
        user_roles: [{ user_id: adminId, role: "platform_admin", institution_id: null }],
      });

      const vaultEnv: NodeJS.ProcessEnv = {
        NODE_ENV: "production",
        SDZ_VAULT_IDENTIFIER: "739150",
        SDZ_VAULT_PASSCODE: "Vault-Pass#Separate-99",
        SDZ_VAULT_EMAIL: "owner@instidz.dz",
      };

      const res = await unlockPlatformVault(
        db,
        { identifier: "739150", passcode: "Vault-Pass#Separate-99" },
        { ipAddress: "127.0.0.1", userAgent: "vitest" },
        vaultEnv,
      );

      expect(res.ok).toBe(true);
      expect(res.requiresTotp).toBe(false);
      expect(res.accessToken).toBeTruthy();

      const verifiedJwt = verifySessionToken(res.accessToken!, TEST_AUTH_SECRET);
      expect(verifiedJwt.valid).toBe(true);
      expect(verifiedJwt.payload.userId).toBe(adminId);

      // profiles.password_hash must remain untouched
      const storedProfile = db.store.profiles.find((p: any) => p.id === adminId)!;
      expect(storedProfile.password_hash).toBe(originalHash);
      expect(verifyPassword(realPassword, storedProfile.password_hash)).toBe(true);
      expect(verifyPassword("Vault-Pass#Separate-99", storedProfile.password_hash)).toBe(false);
      expect(decryptSensitiveValue(storedProfile.totp_secret, TEST_AUTH_SECRET)).toBe(totpSecret);

      // Normal password login with the user's real password still works
      const normalLogin = await authService(db, TEST_AUTH_SECRET).authenticateUser(
        "owner@instidz.dz",
        realPassword,
      );
      expect(normalLogin.requiresTotp).toBe(false);
      expect(normalLogin.token).toBeTruthy();

      // Now enable TOTP and verify Vault respects 2FA challenge without changing password_hash
      storedProfile.totp_enabled = true;
      const totpRes = await unlockPlatformVault(
        db,
        { identifier: "739150", passcode: "Vault-Pass#Separate-99" },
        undefined,
        vaultEnv,
      );
      expect(totpRes.ok).toBe(true);
      expect(totpRes.requiresTotp).toBe(true);
      expect(totpRes.accessToken).toBeNull();
      expect(totpRes.challengeToken).toBeTruthy();
      expect(verifyTotpChallengeToken(totpRes.challengeToken!, TEST_AUTH_SECRET).valid).toBe(true);
      expect(storedProfile.password_hash).toBe(originalHash);
    } finally {
      if (prevAuthSecret !== undefined) process.env.AUTH_SECRET = prevAuthSecret;
      else delete process.env.AUTH_SECRET;
    }
  });

  it("supports salted scrypt$v1$ digest environment variables for Vault and Activity PIN", async () => {
    const prevAuthSecret = process.env.AUTH_SECRET;
    process.env.AUTH_SECRET = TEST_AUTH_SECRET;

    try {
      const adminId = "bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb";
      const originalHash = hashPassword("OwnerStrong#2026");
      const db = createVaultTestDb({
        profiles: [
          {
            id: adminId,
            email: "admin@instidz.dz",
            first_name: "Admin",
            last_name: "Insti",
            institution_id: null,
            password_hash: originalHash,
            totp_enabled: false,
          },
        ],
        user_roles: [{ user_id: adminId, role: "platform_admin", institution_id: null }],
      });

      const digestEnv: NodeJS.ProcessEnv = {
        NODE_ENV: "production",
        SDZ_VAULT_IDENTIFIER_DIGEST: makeScryptDigest("847291"),
        SDZ_VAULT_PASSCODE_DIGEST: makeScryptDigest("StrongVault#Pass2026"),
        ACTIVITY_LOG_PIN_DIGEST: makeScryptDigest("559922"),
        SDZ_VAULT_EMAIL: "admin@instidz.dz",
      };

      const res = await unlockPlatformVault(
        db,
        { identifier: "847291", passcode: "StrongVault#Pass2026" },
        undefined,
        digestEnv,
      );
      expect(res.ok).toBe(true);
      expect(db.store.profiles[0].password_hash).toBe(originalHash);

      await expect(
        verifyActivityLogPinAccess(db, adminId, "559922", digestEnv),
      ).resolves.toBeUndefined();
      await expect(
        verifyActivityLogPinAccess(db, adminId, "000000", digestEnv),
      ).rejects.toThrow(/رمز PIN غير صحيح/);
    } finally {
      if (prevAuthSecret !== undefined) process.env.AUTH_SECRET = prevAuthSecret;
      else delete process.env.AUTH_SECRET;
    }
  });

  it("fails closed in production when Vault or Activity PIN env vars are missing or invalid", async () => {
    const db = createVaultTestDb({
      profiles: [{ id: "u1", email: "owner@instidz.dz", password_hash: "keep-unchanged" }],
      user_roles: [{ user_id: "u1", role: "platform_admin", institution_id: null }],
    });

    const missingVaultEnv: NodeJS.ProcessEnv = {
      NODE_ENV: "production",
      SDZ_VAULT_EMAIL: "owner@instidz.dz",
    };

    expect(() => assertVaultConsoleConfigured(missingVaultEnv)).toThrow(/Fail Closed|مفقود/);
    expect(verifyPlatformConsoleCredentials("123456", "any-pass", missingVaultEnv)).toBe(false);
    await expect(
      unlockPlatformVault(db, { identifier: "123456", passcode: "any-pass" }, undefined, missingVaultEnv),
    ).rejects.toThrow(/Fail Closed|مفقود/);
    expect(db.store.user_sessions).toHaveLength(0);

    const invalidPlaceholderEnv: NodeJS.ProcessEnv = {
      NODE_ENV: "production",
      SDZ_VAULT_IDENTIFIER: "changeme",
      SDZ_VAULT_PASSCODE: "StrongPasscode#2026",
    };
    expect(() => assertVaultConsoleConfigured(invalidPlaceholderEnv)).toThrow(/Fail Closed|غير صالحة/);

    const badDigestEnv: NodeJS.ProcessEnv = {
      NODE_ENV: "production",
      SDZ_VAULT_IDENTIFIER_DIGEST: "scrypt$v1$notvalid",
      SDZ_VAULT_PASSCODE_DIGEST: makeScryptDigest("StrongPass#2026"),
    };
    expect(() => assertVaultConsoleConfigured(badDigestEnv)).toThrow(/Fail Closed|غير صالحة/);

    const missingPinEnv: NodeJS.ProcessEnv = { NODE_ENV: "production" };
    expect(() => assertPlatformActivityPinConfigured(missingPinEnv)).toThrow(/ACTIVITY_LOG_PIN/);
    expect(() => assertActivityLogPinConfigured(undefined, undefined)).toThrow(/ACTIVITY_LOG_PIN/);
    expect(verifyPlatformActivityPin("1234", missingPinEnv)).toBe(false);
    await expect(
      verifyActivityLogPinAccess(db, "u1", "1234", missingPinEnv),
    ).rejects.toThrow(/ACTIVITY_LOG_PIN/);
  });

  it("contains zero hardcoded scrypt digests, backup credentials, or password_hash overwrites in source", () => {
    const vaultServerSrc = readFileSync(
      resolve(process.cwd(), "src/server/auth/platform-vault.server.ts"),
      "utf8",
    );
    const vaultFnSrc = readFileSync(
      resolve(process.cwd(), "src/lib/vault.functions.ts"),
      "utf8",
    );
    const activityFnSrc = readFileSync(
      resolve(process.cwd(), "src/lib/activity-log.functions.ts"),
      "utf8",
    );

    for (const src of [vaultServerSrc, vaultFnSrc, activityFnSrc]) {
      expect(src).not.toMatch(/\bVAULT_PIN_DIGEST\b/);
      expect(src).not.toMatch(/\bVAULT_PASSCODE_DIGEST\b/);
      expect(src).not.toMatch(/scrypt\$v1\$[0-9a-f]+\$[0-9a-f]+/i);
      expect(src).not.toContain("949eaa20c8aad84ab57db0384b777349");
      expect(src).not.toContain("15d52913a84fe9f9d1a6c1aed3fea570");
      expect(src).not.toContain("platform.console@instidz.dz");
      expect(src).not.toContain("updatePasswordHash");
    }
  });

  it("preserves access controls, brute-force lockout, and security audit logging", async () => {
    const prevAuthSecret = process.env.AUTH_SECRET;
    process.env.AUTH_SECRET = TEST_AUTH_SECRET;

    try {
      const adminId = "cccccccc-3333-4333-8333-cccccccccccc";
      const db = createVaultTestDb({
        profiles: [
          {
            id: adminId,
            email: "owner@instidz.dz",
            first_name: "Admin",
            last_name: "User",
            institution_id: null,
            password_hash: hashPassword("Unchanged#2026"),
            totp_enabled: false,
          },
        ],
        user_roles: [{ user_id: adminId, role: "platform_admin", institution_id: null }],
      });

      const env: NodeJS.ProcessEnv = {
        NODE_ENV: "production",
        SDZ_VAULT_IDENTIFIER: "654321",
        SDZ_VAULT_PASSCODE: "VaultSecret#2026",
        ACTIVITY_LOG_PIN: "987654",
        SDZ_VAULT_EMAIL: "owner@instidz.dz",
      };

      // 5 failed Vault attempts log denied audit events and then lock out
      for (let i = 0; i < 5; i++) {
        const bad = await unlockPlatformVault(
          db,
          { identifier: "654321", passcode: "WrongPasscode#1" },
          undefined,
          env,
        );
        expect(bad.ok).toBe(false);
      }
      expect(
        db.store.audit_logs.filter((l: any) => l.action === "vault_unlock_failed"),
      ).toHaveLength(5);

      await expect(
        unlockPlatformVault(
          db,
          { identifier: "654321", passcode: "VaultSecret#2026" },
          undefined,
          env,
        ),
      ).rejects.toThrow(/تم تجاوز الحد المسموح/);

      // Activity log PIN records failed attempts and locks out at 5
      for (let i = 0; i < 5; i++) {
        await expect(
          verifyActivityLogPinAccess(db, adminId, "111111", env),
        ).rejects.toThrow(/رمز PIN غير صحيح/);
      }
      expect(
        db.store.audit_logs.filter((l: any) => l.action === "activity_pin_failed"),
      ).toHaveLength(5);

      await expect(
        verifyActivityLogPinAccess(db, adminId, "987654", env),
      ).rejects.toThrow(/محاولات كثيرة/);

      // Fails closed if no platform_admin exists and no email env var is configured
      const emptyDb = createVaultTestDb();
      await expect(
        unlockPlatformVault(
          emptyDb,
          { identifier: "654321", passcode: "VaultSecret#2026" },
          undefined,
          {
            NODE_ENV: "production",
            SDZ_VAULT_IDENTIFIER: "654321",
            SDZ_VAULT_PASSCODE: "VaultSecret#2026",
          },
        ),
      ).rejects.toThrow(/SDZ_VAULT_EMAIL|PLATFORM_OWNER_EMAIL/);
    } finally {
      if (prevAuthSecret !== undefined) process.env.AUTH_SECRET = prevAuthSecret;
      else delete process.env.AUTH_SECRET;
    }
  });
});
