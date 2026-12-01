import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { DEMO_ACCOUNTS, DEMO_ROLE_HOME, type DemoRoleKey } from "./demo.shared";

export function isDemoModeAllowed(): boolean {
  return process.env.ENABLE_DEMO_MODE !== "false";
}

export const getDemoModeStatus = createServerFn({ method: "GET" }).handler(async () => ({
  enabled: isDemoModeAllowed(),
}));

/**
 * Provisions (idempotently) the isolated demo institution and its three role accounts,
 * then authenticates the requested role through the real authService + session store
 * and sets the HttpOnly session cookie. Can be disabled via ENABLE_DEMO_MODE=false.
 */
export const startDemoSession = createServerFn({ method: "POST" })
  .inputValidator((data: unknown) =>
    z.object({ role: z.enum(["institution_admin", "teacher", "student"]) }).parse(data),
  )
  .handler(async ({ data }) => {
    if (!isDemoModeAllowed()) {
      throw new Error("وضع التجربة غير متاح في بيئة الإنتاج.");
    }

    try {
      const [{ getServiceDb }, { ensureDemoEnvironment }, { authService }, { applyServerSessionCookie, getClientMeta }] =
        await Promise.all([
          import("@/server/db/adapter"),
          import("@/server/demo/demo.service"),
          import("@/server/auth/auth.service"),
          import("@/lib/auth-session.server"),
        ]);

      const db = await getServiceDb();
      const seeded = await ensureDemoEnvironment(db);

      const account = DEMO_ACCOUNTS[data.role];
      const service = authService(db);
      let authResult;
      try {
        authResult = await service.authenticateUser(
          account.email,
          account.password,
          getClientMeta(),
        );
      } catch (err: any) {
        const demoUserId = seeded[data.role === "institution_admin" ? "adminId" : data.role === "teacher" ? "teacherId" : "studentId"];
        if (err?.statusCode === 401 && demoUserId) {
          authResult = await service.issueSessionOrChallengeForUser(demoUserId, getClientMeta());
        } else {
          throw err;
        }
      }

      if (authResult.requiresTotp || !authResult.token) {
        throw new Error("تعذّر إصدار جلسة الدخول التجريبي.");
      }

      const authoritativeRoles = authResult.user.roles ?? [];
      if (!authoritativeRoles.includes(data.role)) {
        throw new Error("تعذّر التحقق من صلاحية الحساب التجريبي.");
      }

      applyServerSessionCookie(authResult.token);

      return {
        ok: true as const,
        role: data.role as DemoRoleKey,
        redirectTo: DEMO_ROLE_HOME[data.role],
        userId: authResult.user.id,
        email: authResult.user.email,
      };
    } catch (err: any) {
      const raw = String(err?.message ?? err ?? "");
      if (raw.includes("DATABASE_URL") || raw.includes("TEST_DATABASE_URL")) {
        throw new Error("قاعدة البيانات غير مهيأة في بيئة الخادم (DATABASE_URL غير مضبوط).");
      }
      if (raw.includes("AUTH_SECRET")) {
        throw new Error("مفتاح توقيع الجلسات (AUTH_SECRET) غير مضبوط في بيئة الخادم.");
      }
      throw err instanceof Error ? err : new Error("تعذّر فتح الحساب التجريبي.");
    }
  });
