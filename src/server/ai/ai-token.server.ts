/** Issues and verifies the short-lived EdDSA (Ed25519) authorization token between the platform and Insti AI. */
import { createPrivateKey, createPublicKey, sign, verify } from "node:crypto";
import type { AiConfig } from "./ai-config.server.ts";

export type AiRole = "institution_admin" | "teacher" | "student";
export const AI_ROLES: readonly AiRole[] = ["institution_admin", "teacher", "student"];

/** The tools that read platform data through the gateway (read-only). */
export const GATEWAY_TOOLS = [
  "get_institution_overview", "get_attendance_stats", "get_results_stats", "get_my_results", "get_schedule",
  "search_students", "get_student_profile", "get_student_results", "get_student_attendance", "get_student_academic_summary",
  "search_teachers", "get_teacher_profile", "get_teacher_assignments", "get_teacher_workload",
] as const;
export type GatewayTool = (typeof GATEWAY_TOOLS)[number];
/** The 2 tools that run inside the AI service and touch no platform data (no gateway involved). */
export const LOCAL_TOOLS = ["platform_help", "draft_announcement", "compare_attendance_periods", "build_report", "draft_notification", "send_notification"] as const;

const PEOPLE_ADMIN = ["search_students", "get_student_profile", "get_student_results", "get_student_attendance", "get_student_academic_summary", "search_teachers", "get_teacher_profile", "get_teacher_assignments", "get_teacher_workload"] as const;
const PEOPLE_TEACHER = ["search_students", "get_student_profile", "get_student_results", "get_student_attendance", "get_student_academic_summary", "get_teacher_profile", "get_teacher_assignments", "get_teacher_workload"] as const;
const PEOPLE_STUDENT = ["get_student_profile", "get_student_attendance", "get_student_academic_summary"] as const;

/** Must mirror insti-ai-service/src/agents.ts (a test asserts the two stay identical). */
export const ROLE_TOOLS: Record<AiRole, readonly string[]> = {
  institution_admin: ["get_institution_overview", "get_attendance_stats", "get_results_stats", "get_schedule", "platform_help", "draft_announcement", "compare_attendance_periods", "build_report", "draft_notification", "send_notification", ...PEOPLE_ADMIN],
  teacher: ["get_attendance_stats", "get_results_stats", "get_schedule", "platform_help", "compare_attendance_periods", "build_report", ...PEOPLE_TEACHER],
  student: ["get_my_results", "get_schedule", "platform_help", ...PEOPLE_STUDENT],
};

export type AiIdentity = { userId: string; institutionId: string; role: AiRole; sessionId: string };
export type AiClaims = { iss: string; aud: string; sub: string; inst: string; role: AiRole; sid: string; scopes: string[]; iat: number; exp: number };

export class AiHttpError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string) {
    super(code);
    this.status = status;
    this.code = code;
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");

export function issueAiToken(identity: AiIdentity, cfg: Pick<AiConfig, "privateKeyPem" | "issuer" | "audience" | "tokenTtlSeconds">, nowMs = Date.now()): string {
  const iat = Math.floor(nowMs / 1000);
  const claims: AiClaims = {
    iss: cfg.issuer,
    aud: cfg.audience,
    sub: identity.userId,
    inst: identity.institutionId,
    role: identity.role,
    sid: identity.sessionId,
    scopes: ROLE_TOOLS[identity.role].map((t) => `tool:${t}`),
    iat,
    exp: iat + Math.min(cfg.tokenTtlSeconds, 300),
  };
  const h = b64({ alg: "EdDSA", typ: "JWT" });
  const p = b64(claims);
  const sig = sign(null, Buffer.from(`${h}.${p}`), createPrivateKey(cfg.privateKeyPem)).toString("base64url");
  return `${h}.${p}.${sig}`;
}

const bad = (why: string) => new AiHttpError(401, `unauthorized_${why}`);

/** The gateway verifies with the public key derived from the platform's own private key. */
export function verifyAiToken(token: string, cfg: Pick<AiConfig, "privateKeyPem" | "issuer" | "audience">, nowMs = Date.now()): AiClaims {
  const parts = typeof token === "string" ? token.split(".") : [];
  if (parts.length !== 3) throw bad("malformed");
  const [h, p, s] = parts as [string, string, string];
  let header: any;
  let c: any;
  try {
    header = JSON.parse(Buffer.from(h, "base64url").toString("utf8"));
    c = JSON.parse(Buffer.from(p, "base64url").toString("utf8"));
  } catch {
    throw bad("malformed");
  }
  if (header?.alg !== "EdDSA" || header?.typ !== "JWT") throw bad("alg");
  const pub = createPublicKey(createPrivateKey(cfg.privateKeyPem));
  if (!verify(null, Buffer.from(`${h}.${p}`), pub, Buffer.from(s, "base64url"))) throw bad("signature");

  const now = Math.floor(nowMs / 1000);
  if (c?.iss !== cfg.issuer || c?.aud !== cfg.audience) throw bad("audience");
  if (!Number.isInteger(c.iat) || !Number.isInteger(c.exp) || c.exp <= c.iat) throw bad("times");
  if (c.exp <= now) throw bad("expired");
  if (c.iat > now + 30) throw bad("future");
  if (c.exp - c.iat > 300) throw bad("lifetime");
  if (typeof c.sub !== "string" || !UUID.test(c.sub) || typeof c.inst !== "string" || !UUID.test(c.inst)) throw bad("ids");
  if (typeof c.sid !== "string" || c.sid.length < 8 || c.sid.length > 128) throw bad("sid");
  if (!AI_ROLES.includes(c.role)) throw bad("role");
  if (!Array.isArray(c.scopes) || c.scopes.some((x: unknown) => typeof x !== "string")) throw bad("scopes");
  return c as AiClaims;
}
