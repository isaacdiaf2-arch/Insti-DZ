import { isDemoEmail, isDemoInstitutionId, isDemoUserId } from "./demo.shared";

export const DEMO_DISABLED_ERROR_MESSAGE = "وضع التجربة غير متاح في بيئة الإنتاج.";

/**
 * Authoritative policy for Demo Mode:
 * - In production (NODE_ENV === "production"), Demo Mode is strictly disabled unless ENABLE_DEMO_MODE === "true".
 * - In development/test environments, Demo Mode remains enabled unless explicitly disabled via ENABLE_DEMO_MODE === "false".
 * - Fails closed if no environment object is available.
 */
export function isDemoModeAllowed(
  env: Record<string, string | undefined> | undefined =
    typeof process !== "undefined" ? process.env : undefined,
): boolean {
  if (!env) return false;
  if (env.NODE_ENV === "production") {
    return env.ENABLE_DEMO_MODE === "true";
  }
  return env.ENABLE_DEMO_MODE !== "false";
}

export function assertDemoModeAllowed(
  env: Record<string, string | undefined> | undefined =
    typeof process !== "undefined" ? process.env : undefined,
): void {
  if (!isDemoModeAllowed(env)) {
    throw new Error(DEMO_DISABLED_ERROR_MESSAGE);
  }
}

export function isDemoPrincipal(principal: {
  userId?: string | null;
  institutionId?: string | null;
  email?: string | null;
}): boolean {
  return (
    isDemoUserId(principal.userId) ||
    isDemoInstitutionId(principal.institutionId) ||
    isDemoEmail(principal.email)
  );
}
