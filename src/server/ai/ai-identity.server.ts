/**
 * Authoritative identity. The platform NEVER trusts identity data from a token alone: user, session,
 * role and institution are re-read from the database on every call.
 */
import { AI_ROLES, AiHttpError, type AiIdentity, type AiRole } from "./ai-token.server.ts";

export type IdentityRepo = {
  findActiveSession(sessionId: string, userId: string): Promise<unknown | null>;
  findProfileById(userId: string): Promise<{ id: string; institution_id?: string | null } | null>;
  getUserRoles(userId: string): Promise<{ role?: string | null; institution_id?: string | null }[]>;
  getInstitutionStatus(institutionId: string): Promise<{ status?: string | null } | null>;
};

const BLOCKED_STATUSES = new Set(["suspended", "expired"]);

/** `sortRoleRows` is injected (it is the platform's own priority ordering from @/lib/auth.shared). */
export async function loadAuthoritativeIdentity(
  repo: IdentityRepo,
  userId: string,
  sessionId: string,
  sortRoleRows: <T extends { role?: string | null }>(rows: T[] | null | undefined) => T[],
): Promise<AiIdentity> {
  if (!sessionId) throw new AiHttpError(401, "unauthorized_session");
  if (!(await repo.findActiveSession(sessionId, userId))) throw new AiHttpError(401, "unauthorized_session");

  const [profile, roleRows] = await Promise.all([repo.findProfileById(userId), repo.getUserRoles(userId)]);
  if (!profile || profile.id !== userId) throw new AiHttpError(401, "unauthorized_account");

  const primary = sortRoleRows(roleRows)[0];
  const role = (primary?.role ?? "student") as string;
  if (!AI_ROLES.includes(role as AiRole)) throw new AiHttpError(403, "role_not_supported");

  const institutionId = primary?.institution_id ?? profile.institution_id ?? null;
  if (!institutionId) throw new AiHttpError(403, "no_institution");

  const inst = await repo.getInstitutionStatus(institutionId);
  if (!inst || BLOCKED_STATUSES.has(String(inst.status))) throw new AiHttpError(403, "institution_inactive");

  return { userId, institutionId, role: role as AiRole, sessionId };
}
