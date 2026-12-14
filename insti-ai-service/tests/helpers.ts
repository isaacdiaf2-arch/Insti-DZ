import { generateKeyPairSync, randomUUID, sign } from "node:crypto";
import type { Claims, Provider, ProviderRequest, ProviderResponse, Role } from "../src/types.ts";

export const keys = generateKeyPairSync("ed25519");
export const PUBLIC_PEM = keys.publicKey.export({ type: "spki", format: "pem" }).toString();
export const INST = randomUUID();
export const USER = randomUUID();
export const ALL_SCOPES = ["get_institution_overview", "get_attendance_stats", "get_results_stats", "get_my_results", "get_schedule", "platform_help", "draft_announcement", "compare_attendance_periods", "build_report", "draft_notification", "send_notification", "search_students", "get_student_profile", "get_student_results", "get_student_attendance", "get_student_academic_summary", "search_teachers", "get_teacher_profile", "get_teacher_assignments", "get_teacher_workload"].map((t) => `tool:${t}`);

const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");

/** Test-only signer. The service itself has no code able to issue tokens. */
export function makeToken(over: Partial<Claims> = {}, opts: { alg?: string; key?: typeof keys.privateKey } = {}): string {
  const now = Math.floor(Date.now() / 1000);
  const claims: Claims = { iss: "insti-dz", aud: "insti-ai", sub: USER, inst: INST, role: "institution_admin" as Role, sid: "session-12345678", scopes: ALL_SCOPES, iat: now, exp: now + 180, ...over };
  const h = b64({ alg: opts.alg ?? "EdDSA", typ: "JWT" });
  const p = b64(claims);
  return `${h}.${p}.${sign(null, Buffer.from(`${h}.${p}`), opts.key ?? keys.privateKey).toString("base64url")}`;
}

export type Script = (req: ProviderRequest, call: number) => ProviderResponse;
export class FakeProvider implements Provider {
  calls: ProviderRequest[] = [];
  script: Script;
  constructor(script: Script) {
    this.script = script;
  }
  async complete(req: ProviderRequest) {
    this.calls.push(req);
    return this.script(req, this.calls.length);
  }
}
