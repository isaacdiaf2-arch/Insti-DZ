import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  DEMO_ACCOUNT_IDS,
  DEMO_ACCOUNTS,
  DEMO_INSTITUTION_EMAIL,
  DEMO_INSTITUTION_ID,
  DEMO_ROLE_HOME,
  isDemoEmail,
  isDemoInstitutionId,
  isDemoUserId,
  type DemoRoleKey,
} from "@/lib/demo.shared";
import { isDemoModeAllowed } from "@/lib/demo.functions";
import { assertDemoModeAllowed, DEMO_DISABLED_ERROR_MESSAGE } from "@/lib/demo-policy";
import { ensureDemoEnvironment } from "@/server/demo/demo.service";
import { authService } from "@/server/auth/auth.service";
import { authenticateBearerToken } from "@/server/auth/bearer";
import { quizService, ForbiddenError } from "@/server/quiz/quiz.service";
import type { DbClient } from "@/server/db/adapter";

function createInMemoryDb() {
  const tables = new Map<string, any[]>();
  const tableRows = (name: string) => {
    if (!tables.has(name)) tables.set(name, []);
    return tables.get(name)!;
  };

  function buildBuilder(tableName: string) {
    let op: "select" | "insert" | "update" | "upsert" | "delete" = "select";
    let selectExpr = "*";
    let payload: any = null;
    let conflictCols: string[] = [];
    const predicates: Array<(r: any) => boolean> = [];
    let orderCol: string | null = null;
    let orderAsc = true;
    let limitN: number | null = null;
    let mode: "many" | "single" | "maybeSingle" = "many";

    const matchesAll = (row: any) => predicates.every((fn) => fn(row));

    const hydrateRelations = (rows: any[]) => {
      if (!selectExpr.includes("(")) return rows.map((r) => ({ ...r }));
      return rows
        .map((row) => {
          const out = { ...row };
          if (tableName === "group_memberships" && selectExpr.includes("groups")) {
            const g = tableRows("groups").find((x) => x.id === row.group_id) ?? null;
            if (!g && selectExpr.includes("groups!inner")) return null;
            out.groups = g ? { ...g } : null;
          }
          if (tableName === "assessments") {
            if (selectExpr.includes("modules(")) {
              const m = tableRows("modules").find((x) => x.id === row.module_id) ?? null;
              out.modules = m ? { name: m.name } : null;
            }
            if (selectExpr.includes("exams(")) {
              const e = tableRows("exams").find((x) => x.id === row.exam_id) ?? null;
              out.exams = e ? { duration_minutes: e.duration_minutes } : null;
            }
          }
          if (tableName === "exams" && selectExpr.includes("questions(")) {
            const qs = tableRows("questions")
              .filter((q) => q.exam_id === row.id)
              .map((q) => ({
                ...q,
                options: tableRows("options").filter((o) => o.question_id === q.id),
              }));
            out.questions = qs;
          }
          return out;
        })
        .filter(Boolean);
    };

    const exec = async () => {
      const list = tableRows(tableName);

      if (op === "select") {
        let rows = list.filter(matchesAll);
        rows = hydrateRelations(rows);
        if (orderCol) {
          const col = orderCol;
          rows.sort((a, b) => {
            const av = a[col];
            const bv = b[col];
            if (av === bv) return 0;
            return (av < bv ? -1 : 1) * (orderAsc ? 1 : -1);
          });
        }
        if (limitN !== null) rows = rows.slice(0, limitN);

        if (mode === "single") {
          return rows.length === 1
            ? { data: rows[0], error: null }
            : { data: null, error: { message: "Expected single row" } };
        }
        if (mode === "maybeSingle") {
          return { data: rows[0] ?? null, error: null };
        }
        return { data: rows, error: null };
      }

      if (op === "insert") {
        const isArr = Array.isArray(payload);
        const items = (isArr ? payload : [payload]).map((item: Record<string, any>) => ({
          id: item.id ?? randomUUID(),
          created_at: item.created_at ?? new Date().toISOString(),
          updated_at: item.updated_at ?? new Date().toISOString(),
          ...(tableName === "profiles" && item.totp_enabled === undefined ? { totp_enabled: false } : {}),
          ...(tableName === "schedules" && item.archived === undefined ? { archived: false } : {}),
          ...item,
        }));
        list.push(...items);
        if (mode === "single") return { data: items[0], error: null };
        if (mode === "maybeSingle") return { data: items[0] ?? null, error: null };
        return { data: isArr ? items : items[0], error: null };
      }

      if (op === "upsert") {
        const isArr = Array.isArray(payload);
        const items = isArr ? payload : [payload];
        const out: any[] = [];
        for (const raw of items) {
          const existing = list.find((row) =>
            conflictCols.every((c) => String(row[c] ?? "").toLowerCase() === String(raw[c] ?? "").toLowerCase()),
          );
          if (existing) {
            Object.assign(existing, raw, { updated_at: new Date().toISOString() });
            out.push({ ...existing });
          } else {
            const created = {
              id: raw.id ?? randomUUID(),
              created_at: new Date().toISOString(),
              updated_at: new Date().toISOString(),
              ...raw,
            };
            list.push(created);
            out.push({ ...created });
          }
        }
        if (mode === "single") return { data: out[0], error: null };
        return { data: isArr ? out : out[0], error: null };
      }

      if (op === "update") {
        const updated: any[] = [];
        for (const row of list) {
          if (matchesAll(row)) {
            Object.assign(row, payload, { updated_at: new Date().toISOString() });
            updated.push({ ...row });
          }
        }
        if (mode === "single") {
          return updated.length === 1
            ? { data: updated[0], error: null }
            : { data: null, error: { message: "Expected single row" } };
        }
        return { data: updated, error: null };
      }

      if (op === "delete") {
        const kept: any[] = [];
        const deleted: any[] = [];
        for (const row of list) {
          if (matchesAll(row)) deleted.push(row);
          else kept.push(row);
        }
        tables.set(tableName, kept);
        return { data: deleted, error: null };
      }

      return { data: [], error: null };
    };

    const builder: any = {
      select: (fields = "*") => {
        if (op === "select") selectExpr = fields;
        return builder;
      },
      insert: (data: any) => {
        op = "insert";
        payload = data;
        return builder;
      },
      update: (data: any) => {
        op = "update";
        payload = data;
        return builder;
      },
      upsert: (data: any, opts?: { onConflict?: string }) => {
        op = "upsert";
        payload = data;
        conflictCols = (opts?.onConflict ?? "id").split(",").map((s) => s.trim());
        return builder;
      },
      delete: () => {
        op = "delete";
        return builder;
      },
      eq: (col: string, val: any) => {
        predicates.push((r) => r[col] === val);
        return builder;
      },
      neq: (col: string, val: any) => {
        predicates.push((r) => r[col] !== val);
        return builder;
      },
      ilike: (col: string, pattern: string) => {
        const needle = pattern.replace(/%/g, "").toLowerCase();
        predicates.push((r) => String(r[col] ?? "").toLowerCase() === needle || String(r[col] ?? "").toLowerCase().includes(needle));
        return builder;
      },
      in: (col: string, vals: any[]) => {
        const set = new Set(vals);
        predicates.push((r) => set.has(r[col]));
        return builder;
      },
      not: (col: string, opName: string, val: any) => {
        if (opName === "is" && val === null) {
          predicates.push((r) => r[col] !== null && r[col] !== undefined);
        }
        return builder;
      },
      order: (col: string, opts?: { ascending?: boolean }) => {
        orderCol = col;
        orderAsc = opts?.ascending ?? true;
        return builder;
      },
      limit: (n: number) => {
        limitN = n;
        return builder;
      },
      single: () => {
        mode = "single";
        return exec();
      },
      maybeSingle: () => {
        mode = "maybeSingle";
        return exec();
      },
      then: (onfulfilled?: any, onrejected?: any) => exec().then(onfulfilled, onrejected),
    };

    return builder;
  }

  return {
    tables,
    tableRows,
    client: {
      from: (table: string) => buildBuilder(table),
    } as unknown as DbClient,
  };
}

describe("Demo Accounts Authentication, Idempotent Provisioning & RBAC", () => {
  it("disables demo mode in production unless ENABLE_DEMO_MODE==='true' while preserving development/test behavior", () => {
    const prevNodeEnv = process.env.NODE_ENV;
    const prevDemo = process.env.ENABLE_DEMO_MODE;
    try {
      process.env.NODE_ENV = "production";
      delete process.env.ENABLE_DEMO_MODE;
      expect(isDemoModeAllowed()).toBe(false);
      expect(() => assertDemoModeAllowed()).toThrow(DEMO_DISABLED_ERROR_MESSAGE);

      for (const nonTrueValue of ["false", "", "1", "yes", "TRUE", " true "]) {
        process.env.ENABLE_DEMO_MODE = nonTrueValue;
        expect(isDemoModeAllowed()).toBe(false);
      }

      process.env.ENABLE_DEMO_MODE = "true";
      expect(isDemoModeAllowed()).toBe(true);
      expect(() => assertDemoModeAllowed()).not.toThrow();

      process.env.NODE_ENV = "development";
      delete process.env.ENABLE_DEMO_MODE;
      expect(isDemoModeAllowed()).toBe(true);

      process.env.ENABLE_DEMO_MODE = "false";
      expect(isDemoModeAllowed()).toBe(false);

      process.env.NODE_ENV = "test";
      delete process.env.ENABLE_DEMO_MODE;
      expect(isDemoModeAllowed()).toBe(true);

      expect(isDemoModeAllowed({ NODE_ENV: "production" })).toBe(false);
      expect(isDemoModeAllowed({ NODE_ENV: "production", ENABLE_DEMO_MODE: "true" })).toBe(true);
      expect(isDemoModeAllowed(null as unknown as Record<string, string | undefined>)).toBe(false);
    } finally {
      if (prevNodeEnv !== undefined) process.env.NODE_ENV = prevNodeEnv;
      else delete process.env.NODE_ENV;
      if (prevDemo !== undefined) process.env.ENABLE_DEMO_MODE = prevDemo;
      else delete process.env.ENABLE_DEMO_MODE;
    }
  });

  it("blocks demo provisioning, direct demo login, TOTP/vault issuance, and existing demo bearer sessions in production without affecting real users", async () => {
    const store = createInMemoryDb();
    const secret = "test-demo-prod-guard-secret-32-chars-2026";
    const { hashPassword } = await import("@/server/auth/crypto");

    // Seed demo environment while in test mode, plus a real institutional account
    const seeded = await ensureDemoEnvironment(store.client);
    const demoAuth = authService(store.client, secret);
    const issuedInDev = await demoAuth.authenticateUser(
      DEMO_ACCOUNTS.institution_admin.email,
      DEMO_ACCOUNTS.institution_admin.password,
    );
    expect(issuedInDev.token).toBeTruthy();

    const realInstId = "aaaaaaaa-0000-4000-8000-000000000099";
    const realUserId = "bbbbbbbb-0000-4000-8000-000000000099";
    const realEmail = "director@real-school.dz";
    const realPass = "RealStrongPass#2026";
    store.tableRows("institutions").push({
      id: realInstId,
      name: "مدرسة حقيقية",
      email: "contact@real-school.dz",
      status: "active",
    });
    store.tableRows("profiles").push({
      id: realUserId,
      email: realEmail,
      first_name: "أحمد",
      last_name: "مدير",
      institution_id: realInstId,
      password_hash: hashPassword(realPass),
      totp_enabled: false,
    });
    store.tableRows("user_roles").push({
      user_id: realUserId,
      role: "institution_admin",
      institution_id: realInstId,
    });

    const prevNodeEnv = process.env.NODE_ENV;
    const prevDemo = process.env.ENABLE_DEMO_MODE;
    try {
      process.env.NODE_ENV = "production";
      delete process.env.ENABLE_DEMO_MODE;

      // 1. Provisioning blocked
      await expect(ensureDemoEnvironment(store.client)).rejects.toThrow(DEMO_DISABLED_ERROR_MESSAGE);

      // 2. Direct login via credentials blocked for all demo roles (even though DB rows exist)
      const sessionCountBefore = store.tableRows("user_sessions").length;
      for (const role of ["institution_admin", "teacher", "student"] as DemoRoleKey[]) {
        await expect(
          demoAuth.authenticateUser(DEMO_ACCOUNTS[role].email, DEMO_ACCOUNTS[role].password),
        ).rejects.toThrow(DEMO_DISABLED_ERROR_MESSAGE);
      }
      expect(store.tableRows("user_sessions")).toHaveLength(sessionCountBefore);

      // 3. Direct session issuance / post-TOTP issuance blocked for demo user IDs
      await expect(demoAuth.issueSessionOrChallengeForUser(seeded.adminId)).rejects.toThrow(
        DEMO_DISABLED_ERROR_MESSAGE,
      );
      await expect(demoAuth.issueSessionAfterTotp(seeded.studentId)).rejects.toThrow(
        DEMO_DISABLED_ERROR_MESSAGE,
      );

      // 4. Existing active demo bearer/cookie token rejected on protected server calls
      await expect(
        authenticateBearerToken(issuedInDev.token!, store.client, secret, {
          requireSessionRecord: true,
        }),
      ).rejects.toThrow(/Demo mode is disabled in production/i);

      // 5. Real user login and bearer verification still succeed in production
      const realLogin = await demoAuth.authenticateUser(realEmail, realPass);
      expect(realLogin.requiresTotp).toBe(false);
      expect(realLogin.token).toBeTruthy();

      const realCtx = await authenticateBearerToken(realLogin.token!, store.client, secret, {
        requireSessionRecord: true,
      });
      expect(realCtx.userId).toBe(realUserId);
      expect(realCtx.claims.role).toBe("institution_admin");
      expect(realCtx.claims.institution_id).toBe(realInstId);
    } finally {
      if (prevNodeEnv !== undefined) process.env.NODE_ENV = prevNodeEnv;
      else delete process.env.NODE_ENV;
      if (prevDemo !== undefined) process.env.ENABLE_DEMO_MODE = prevDemo;
      else delete process.env.ENABLE_DEMO_MODE;
    }
  });

  it("identifies reserved demo institution, emails, and user UUIDs strictly", () => {
    expect(isDemoInstitutionId(DEMO_INSTITUTION_ID)).toBe(true);
    expect(isDemoInstitutionId(DEMO_INSTITUTION_ID.toUpperCase())).toBe(true);
    expect(isDemoInstitutionId("99999999-9999-9999-9999-999999999999")).toBe(false);
    expect(isDemoInstitutionId(null)).toBe(false);

    for (const id of Object.values(DEMO_ACCOUNT_IDS)) {
      expect(isDemoUserId(id)).toBe(true);
    }
    expect(isDemoUserId("99999999-9999-9999-9999-999999999999")).toBe(false);
    expect(isDemoUserId(undefined)).toBe(false);

    expect(isDemoEmail("DEMO.ADMIN@STUDYDz.DZ")).toBe(true);
    expect(isDemoEmail(DEMO_INSTITUTION_EMAIL)).toBe(true);
    expect(isDemoEmail("director@real-school.dz")).toBe(false);
    expect(isDemoEmail(null)).toBe(false);
  });

  it("provisions isolated demo institution, accounts, academic graph, and authenticates each role cleanly", async () => {
    const store = createInMemoryDb();
    const secret = "test-demo-auth-secret-minimum-32-chars-2026";

    // First provisioning
    const seeded1 = await ensureDemoEnvironment(store.client);
    expect(store.tableRows("institutions")).toHaveLength(1);
    expect(store.tableRows("institutions")[0].email).toBe(DEMO_INSTITUTION_EMAIL);
    expect(store.tableRows("institutions")[0].status).toBe("active");
    expect(store.tableRows("profiles")).toHaveLength(3);
    expect(store.tableRows("user_roles")).toHaveLength(3);
    expect(store.tableRows("assessments").some((a) => a.kind === "quiz" && a.published && a.exam_id)).toBe(true);

    // Second provisioning must be completely idempotent (no duplicate rows)
    const seeded2 = await ensureDemoEnvironment(store.client);
    expect(seeded2.institutionId).toBe(seeded1.institutionId);
    expect(store.tableRows("institutions")).toHaveLength(1);
    expect(store.tableRows("profiles")).toHaveLength(3);
    expect(store.tableRows("user_roles")).toHaveLength(3);
    expect(store.tableRows("classes")).toHaveLength(1);
    expect(store.tableRows("subjects")).toHaveLength(1);
    expect(store.tableRows("schedules")).toHaveLength(2);
    expect(store.tableRows("lessons")).toHaveLength(2);
    expect(store.tableRows("exams")).toHaveLength(1);
    expect(store.tableRows("assessments")).toHaveLength(2);
    expect(store.tableRows("results")).toHaveLength(1);

    // Authenticate each demo role via the real authService and verify session binding + authoritative roles
    const auth = authService(store.client, secret);
    const rolesToTest: DemoRoleKey[] = ["institution_admin", "teacher", "student"];

    for (const role of rolesToTest) {
      const account = DEMO_ACCOUNTS[role];
      const loginResult = await auth.authenticateUser(account.email, account.password, {
        ipAddress: "127.0.0.1",
        userAgent: "vitest-demo-suite",
      });

      expect(loginResult.requiresTotp).toBe(false);
      expect(loginResult.token).toBeTruthy();
      expect(loginResult.user.roles).toContain(role);

      const authCtx = await authenticateBearerToken(loginResult.token!, store.client, secret, {
        requireSessionRecord: true,
      });

      expect(authCtx.claims.role).toBe(role);
      expect(authCtx.claims.roles).toEqual([role]);
      expect(authCtx.claims.institution_id).toBe(seeded1.institutionId);
      expect(DEMO_ROLE_HOME[role]).toBe(
        role === "institution_admin" ? "/institution" : role === "teacher" ? "/teacher" : "/student",
      );
    }

    // Verify all 3 real sessions were created in user_sessions + 3 login events in audit_logs
    expect(store.tableRows("user_sessions")).toHaveLength(3);
    expect(store.tableRows("audit_logs").filter((l) => l.action === "login" && l.result === "success")).toHaveLength(3);

    // Verify demo student sees live published quiz via quizService, while demo teacher cannot access student quiz list
    const quizzes = await quizService(store.client).list(seeded1.studentId);
    expect(quizzes).toHaveLength(1);
    expect(quizzes[0].title).toBe("اختبار تجريبي في الرياضيات");
    await expect(quizService(store.client).list(seeded1.teacherId)).rejects.toThrow(ForbiddenError);
  });

  it("repairs suspended demo institution or altered password hash automatically during ensureDemoEnvironment", async () => {
    const store = createInMemoryDb();
    const seeded = await ensureDemoEnvironment(store.client);

    // Simulate tampered state
    store.tableRows("institutions")[0].status = "expired";
    store.tableRows("profiles").find((p) => p.id === seeded.studentId)!.password_hash = "corrupted-hash";

    await ensureDemoEnvironment(store.client);

    expect(store.tableRows("institutions")[0].status).toBe("active");
    const secret = "test-demo-auth-secret-minimum-32-chars-2026";
    const loginResult = await authService(store.client, secret).authenticateUser(
      DEMO_ACCOUNTS.student.email,
      DEMO_ACCOUNTS.student.password,
    );
    expect(loginResult.token).toBeTruthy();
  });

  it("sets Partitioned SameSite=None Secure cookies on HTTPS proxy requests and Lax on HTTP localhost", async () => {
    const { isHttpsRequest, getSessionCookieOptions } = await import("@/lib/auth-session.server");
    const httpsProxyReq = new Request("http://localhost:3000/_serverFn/test", {
      headers: {
        "x-forwarded-proto": "https",
        origin: "https://ais-dev-example.run.app",
      },
    });
    expect(isHttpsRequest(httpsProxyReq)).toBe(true);
    expect(getSessionCookieOptions(httpsProxyReq)).toEqual({
      httpOnly: true,
      sameSite: "none",
      secure: true,
      partitioned: true,
      path: "/",
    });

    const httpLocalReq = new Request("http://localhost:3000/_serverFn/test");
    const prevEnv = process.env.NODE_ENV;
    try {
      process.env.NODE_ENV = "development";
      expect(isHttpsRequest(httpLocalReq)).toBe(false);
      expect(getSessionCookieOptions(httpLocalReq)).toEqual({
        httpOnly: true,
        sameSite: "lax",
        secure: false,
        path: "/",
      });
    } finally {
      if (prevEnv !== undefined) process.env.NODE_ENV = prevEnv;
      else delete process.env.NODE_ENV;
    }
  });

  it("handles missing 0011 auth_lookup_by_email RPC (42883) via profiles fallback while rejecting 42501 permission denied", async () => {
    const { authRepository } = await import("@/server/auth/auth.repository");
    const mockProfile = {
      id: "11111111-1111-1111-1111-111111111111",
      email: "user@instidz.dz",
      first_name: "أمين",
      last_name: "علي",
      institution_id: null,
      totp_enabled: false,
      password_hash: "hash",
    };

    const db42883: any = {
      drizzle: {
        select: () => ({
          from: () => ({
            where: () => ({
              limit: async () => [mockProfile],
            }),
          }),
        }),
      },
      rpc: async () => ({
        data: null,
        error: { code: "42883", message: "function public.auth_lookup_by_email(text) does not exist" },
      }),
    };
    const found = await authRepository(db42883).findAuthRecordByEmail("user@instidz.dz");
    expect(found?.id).toBe(mockProfile.id);

    const db42501: any = {
      drizzle: {},
      rpc: async () => ({
        data: null,
        error: { code: "42501", message: "permission denied for function auth_lookup_by_email" },
      }),
      from: () => {
        throw new Error("Must not bypass 42501");
      },
    };
    await expect(authRepository(db42501).findAuthRecordByEmail("user@instidz.dz")).rejects.toThrow(/42501|permission denied|Database error/i);
  });

  it("verifies salted scrypt vault digests without accepting wrong credentials", async () => {
    const { scryptSync, randomBytes } = await import("node:crypto");
    const { verifyScryptDigest, verifyPlatformConsoleCredentials, verifyPlatformActivityPin } = await import(
      "@/server/auth/platform-vault.server"
    );

    const salt = randomBytes(16).toString("hex");
    const derived = scryptSync("SyntheticVaultPass#99", salt, 64, { N: 16384, r: 8, p: 1 }).toString("hex");
    const digest = `scrypt$v1$${salt}$${derived}`;

    expect(verifyScryptDigest("SyntheticVaultPass#99", digest)).toBe(true);
    expect(verifyScryptDigest("WrongPass", digest)).toBe(false);
    expect(verifyScryptDigest("SyntheticVaultPass#99", "invalid-format")).toBe(false);

    expect(verifyPlatformConsoleCredentials("0000000000", "wrong-pass")).toBe(false);
    expect(verifyPlatformActivityPin("0000000000")).toBe(false);
  });
});

