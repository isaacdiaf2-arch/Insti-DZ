/**
 * Binds the AI HTTP handlers to the platform's real session check and database access.
 * All gateway queries go through withRlsDbClient(userId): the existing RLS context (app.current_user_id) applies.
 */
import { sortRoleRows } from "@/lib/auth.shared";
import { authRepository } from "@/server/auth/auth.repository";
import { getAuthSecret, verifySessionToken } from "@/server/auth/crypto";
import { withRlsDbClient } from "@/server/db/adapter";
import type { HttpDeps } from "./ai-http.server";
import type { IdentityRepo } from "./ai-identity.server";

export function buildAiHttpDeps(): HttpDeps {
  return {
    verifySession(token) {
      try {
        const check = verifySessionToken(token.trim(), getAuthSecret());
        if (!check.valid || !check.payload || check.payload.scope === "totp_pending") return null;
        const userId = check.payload.userId || check.payload.sub;
        const sessionId = typeof check.payload.sessionId === "string" && check.payload.sessionId.trim() ? check.payload.sessionId.trim() : null;
        return typeof userId === "string" ? { userId, sessionId } : null;
      } catch {
        return null;
      }
    },
    withUser: (userId, fn) =>
      withRlsDbClient(userId, (db) =>
        fn({
          repo: authRepository(db) as unknown as IdentityRepo,
          exec: async (text, values) => Array.from(await db.sql.unsafe(text, values as any[])) as Record<string, unknown>[],
        }),
      ),
    sortRoleRows,
  };
}
