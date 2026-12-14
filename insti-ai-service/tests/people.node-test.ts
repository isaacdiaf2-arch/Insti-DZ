import test, { after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { ApprovalEngine, MemoryApprovalStore } from "../src/approvals.ts";
import { MemoryAuditStore } from "../src/audit.ts";
import { AGENTS } from "../src/agents.ts";
import type { Gateway } from "../src/gateway.ts";
import { MemoryConversationStore, runChat, type Deps } from "../src/orchestrator.ts";
import { TOOLS, allowedTools, domainCoverage, validateToolArgs } from "../src/tools.ts";
import { verifyToken, loadPublicKey } from "../src/token.ts";
import { ABSENT_STATUS, PEOPLE_TOOLS, peopleSchemas } from "../../src/server/ai/ai-gateway-people.server.ts";
import { GATEWAY_TOOLS, ROLE_TOOLS } from "../../src/server/ai/ai-token.server.ts";
import { ALL_SCOPES, FakeProvider, PUBLIC_PEM, makeToken } from "./helpers.ts";
import { summarizeAttendance } from "../src/brain/analytics.ts";

const keepAlive = setInterval(() => {}, 1000);
after(() => clearInterval(keepAlive));
const claimsOf = (over = {}) => verifyToken(makeToken(over), loadPublicKey(PUBLIC_PEM), { audience: "insti-ai", issuer: "insti-dz" });
const PEOPLE = ["search_students", "get_student_profile", "get_student_results", "get_student_attendance", "get_student_academic_summary", "search_teachers", "get_teacher_profile", "get_teacher_assignments", "get_teacher_workload"];

test("people tools: service registry, agents, platform token scopes and gateway schemas describe the same set", () => {
  assert.deepEqual([...PEOPLE_TOOLS].sort(), [...PEOPLE].sort());
  for (const n of PEOPLE) {
    const def = TOOLS.find((t) => t.name === n)!;
    assert.equal(def.kind, "gateway", n);
    assert.ok(!def.sensitive && !def.needsExecutor, `${n} is read-only`);
    assert.ok((GATEWAY_TOOLS as readonly string[]).includes(n), n);
    for (const role of def.roles) {
      assert.ok(AGENTS[role].tools.includes(n), `${role} agent has ${n}`);
      assert.ok(ROLE_TOOLS[role].includes(n), `${role} token scope has ${n}`);
    }
    // a role that the tool does not list must hold neither the agent entry nor the scope
    for (const role of ["institution_admin", "teacher", "student"] as const) if (!def.roles.includes(role)) {
      assert.ok(!AGENTS[role].tools.includes(n) && !ROLE_TOOLS[role].includes(n), `${role} must not hold ${n}`);
    }
  }
});

test("people tools: no tool accepts institution/user/role/sql arguments; unknown keys are rejected on both sides", () => {
  for (const n of PEOPLE) {
    const def = TOOLS.find((t) => t.name === n)!;
    for (const bad of ["institution_id", "user_id", "role", "sql", "where"]) {
      assert.throws(() => validateToolArgs(def, { ...(def.args.student_id && !def.args.student_id.optional ? { student_id: randomUUID() } : {}), ...(def.args.query ? { query: "ab" } : {}), [bad]: "x" }), (e: any) => e.status === 400, `${n} accepts ${bad}`);
      assert.equal((peopleSchemas as any)[n].safeParse({ ...(n === "get_student_results" ? { student_id: randomUUID() } : {}), ...(n.startsWith("search") ? { query: "ab" } : {}), [bad]: "x" }).success, false, `${n} gateway schema accepts ${bad}`);
    }
  }
  assert.throws(() => validateToolArgs(TOOLS.find((t) => t.name === "get_student_profile")!, { student_id: "1; drop table profiles" }), (e: any) => e.status === 400);
});

test("people tools: the absence spelling list is identical in the service and the platform", () => {
  assert.equal(ABSENT_STATUS.source, /^(absent|absente|absence|abs|غائب|غياب|غايب)$/i.source);
  assert.equal(summarizeAttendance({ by_status: [{ status: "غائب", records: 1 }, { status: "present", records: 3 }] })!.absent, 1);
});

test("people tools: per-role visibility in the capability matrix", () => {
  const names = (role: any) => allowedTools(AGENTS[role as keyof typeof AGENTS].tools, role, ALL_SCOPES).map((t) => t.name).filter((n) => PEOPLE.includes(n)).sort();
  assert.deepEqual(names("student"), ["get_student_academic_summary", "get_student_attendance", "get_student_profile"]);
  assert.ok(!names("teacher").includes("search_teachers"));
  assert.ok(names("teacher").includes("search_students"));
  assert.deepEqual(names("institution_admin"), [...PEOPLE].sort());
  assert.deepEqual(domainCoverage("student").student, ["get_my_results", "get_student_profile", "get_student_attendance", "get_student_academic_summary"]);
  assert.ok(domainCoverage("teacher").teacher.includes("get_teacher_workload"));
  assert.deepEqual(domainCoverage("student").teacher, []);
});

class FakeGateway implements Gateway {
  calls: { tool: string; args: any }[] = [];
  reply: (t: string, a: any) => unknown = () => ({ ok: true });
  async call(tool: string, args: any) { this.calls.push({ tool, args }); return this.reply(tool, args); }
}
const mk = (p: FakeProvider, gw = new FakeGateway()) => {
  const audit = new MemoryAuditStore();
  const d: Deps = { provider: p, gateway: gw, audit, approvals: new ApprovalEngine(new MemoryApprovalStore()), conversations: new MemoryConversationStore(), budgetMs: 2000 };
  return { d, audit, gw };
};
const call = (name: string, input: any) => ({ text: "", toolCalls: [{ id: "c", name, input }] });

test("people tools: sensitive reads are audited with the target id and no personal data; a platform 404 stays opaque to the model", async () => {
  const target = randomUUID();
  const gw = new FakeGateway();
  gw.reply = () => { throw Object.assign(new Error("x"), { status: 404, code: "not_found" }); };
  const p = new FakeProvider((_r, n) => (n === 1 ? call("get_student_profile", { student_id: target }) : n === 2 ? call("search_students", { query: "Benali" }) : { text: "لم أجد.", toolCalls: [] }));
  const { d, audit } = mk(p, gw);
  await runChat(d, { claims: claimsOf(), token: "t", message: "معلومات عن الطالب" });
  const entries = audit.list().filter((e) => e.event === "tool_failed" || e.event === "tool_called");
  assert.equal(entries.length, 2);
  assert.ok(entries.every((e) => e.tool));
  const text = JSON.stringify(audit.list());
  assert.ok(!text.includes("Benali"), "the search text is never stored, only its length");
  // success path
  const gw2 = new FakeGateway();
  gw2.reply = () => ({ student: { id: target, first_name: "A", last_name: "B" } });
  const p2 = new FakeProvider((_r, n) => (n === 1 ? call("get_student_profile", { student_id: target }) : { text: "ok", toolCalls: [] }));
  const m2 = mk(p2, gw2);
  await runChat(m2.d, { claims: claimsOf(), token: "t", message: "ملف الطالب" });
  const ok = m2.audit.list().find((e) => e.event === "tool_called")!;
  assert.equal(ok.detail!.sensitive_read, true);
  assert.equal(ok.detail!.target, target);
  assert.deepEqual(ok.detail!.args, ["student_id"]);
  // the model-supplied scope fields never reach the gateway
  const p3 = new FakeProvider((_r, n) => (n === 1 ? call("get_student_profile", { student_id: target, institution_id: randomUUID() }) : { text: "x", toolCalls: [] }));
  const m3 = mk(p3);
  await runChat(m3.d, { claims: claimsOf(), token: "t", message: "x" });
  assert.equal(m3.gw.calls.length, 0);
});

test("people tools: a student session cannot even be offered institution-wide or other-people tools", async () => {
  const p = new FakeProvider((_r, n) => (n === 1 ? call("search_students", { query: "ab" }) : n === 2 ? call("get_teacher_profile", {}) : { text: "غير مسموح", toolCalls: [] }));
  const { d, audit, gw } = mk(p);
  const student = claimsOf({ role: "student", scopes: ROLE_TOOLS.student.map((t) => `tool:${t}`) });
  await runChat(d, { claims: student, token: "t", message: "ابحث عن الطالب أحمد" });
  assert.equal(gw.calls.length, 0);
  assert.deepEqual(audit.list().filter((e) => e.event === "tool_denied").map((e) => e.tool), ["search_students", "get_teacher_profile"]);
  assert.ok(!p.calls[0]!.tools.some((t) => /teacher|search/.test(t.name)));
});

test("people tools: HttpGateway keeps 404 as not_found and 400 as invalid_arguments (no 502 noise, no hint about why)", async () => {
  const { HttpGateway } = await import("../src/gateway.ts");
  const mkFetch = (status: number) => (async () => new Response(JSON.stringify({ error: "x" }), { status })) as unknown as typeof fetch;
  const sig = new AbortController().signal;
  await assert.rejects(new HttpGateway("http://127.0.0.1:1", mkFetch(404)).call("get_student_profile", {}, "t", sig), (e: any) => e.status === 404 && e.code === "not_found");
  await assert.rejects(new HttpGateway("http://127.0.0.1:1", mkFetch(400)).call("get_student_profile", {}, "t", sig), (e: any) => e.status === 400 && e.code === "invalid_arguments");
  await assert.rejects(new HttpGateway("http://127.0.0.1:1", mkFetch(403)).call("get_student_profile", {}, "t", sig), (e: any) => e.code === "gateway_denied");
  await assert.rejects(new HttpGateway("http://127.0.0.1:1", mkFetch(500)).call("get_student_profile", {}, "t", sig), (e: any) => e.status === 502);
});
