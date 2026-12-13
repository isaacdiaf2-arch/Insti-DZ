import test, { after } from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { ApprovalEngine, MemoryApprovalStore } from "../src/approvals.ts";
import { MemoryAuditStore } from "../src/audit.ts";
import { MemoryConversationStore, runChat, type Deps } from "../src/orchestrator.ts";
import { AnthropicProvider, OpenAiCompatibleProvider } from "../src/providers.ts";
import { HttpGateway, type Gateway } from "../src/gateway.ts";
import { createApp } from "../src/server.ts";
import { TOOLS } from "../src/tools.ts";
import { HttpError } from "../src/types.ts";
import { ALL_SCOPES, FakeProvider, INST, PUBLIC_PEM, USER, makeToken } from "./helpers.ts";
import { verifyToken, loadPublicKey } from "../src/token.ts";

// AbortSignal.timeout timers are unref'd; a real server keeps the loop alive, a bare test needs this.
const keepAlive = setInterval(() => {}, 1000);
after(() => clearInterval(keepAlive));
const claimsOf = (over = {}) => verifyToken(makeToken(over), loadPublicKey(PUBLIC_PEM), { audience: "insti-ai", issuer: "insti-dz" });
class FakeGateway implements Gateway {
  calls: { tool: string; args: any; token: string }[] = [];
  reply: (tool: string) => unknown = () => ({ ok: true });
  async call(tool: string, args: any, token: string) { this.calls.push({ tool, args, token }); return this.reply(tool); }
}
function deps(provider: FakeProvider, gw = new FakeGateway()) {
  const audit = new MemoryAuditStore();
  const d: Deps = { provider, gateway: gw, audit, approvals: new ApprovalEngine(new MemoryApprovalStore()), conversations: new MemoryConversationStore(), budgetMs: 2000 };
  return { d, audit, gw };
}
const callTool = (name: string, input: any = {}) => ({ text: "", toolCalls: [{ id: "c1", name, input }] });

test("flow: tool call -> gateway with the user's token -> answer; audit has metadata only", async () => {
  const p = new FakeProvider((_r, n) => (n === 1 ? callTool("get_attendance_stats", { from: "2026-12-01" }) : { text: "Absences: 3", toolCalls: [] }));
  const { d, audit, gw } = deps(p);
  const tok = makeToken();
  const out = await runChat(d, { claims: claimsOf(), token: tok, message: "attendance this month?" });
  assert.equal(out.reply, "Absences: 3");
  assert.equal(gw.calls[0]!.tool, "get_attendance_stats");
  assert.equal(gw.calls[0]!.token, tok);
  const dump = JSON.stringify(audit.list());
  assert.ok(audit.list().some((e) => e.event === "tool_called" && e.tool === "get_attendance_stats"));
  assert.doesNotMatch(dump, /attendance this month|Absences/); // no message text / results in audit
});

test("flow: a student cannot use admin tools even if the model asks for them", async () => {
  const p = new FakeProvider((_r, n) => (n === 1 ? callTool("get_institution_overview") : { text: "denied", toolCalls: [] }));
  const { d, audit, gw } = deps(p);
  await runChat(d, { claims: claimsOf({ role: "student" }), token: makeToken({ role: "student" }), message: "overview" });
  assert.equal(gw.calls.length, 0);
  assert.ok(audit.list().some((e) => e.event === "tool_denied" && e.status === "denied"));
  assert.ok(!p.calls[0]!.tools.some((t) => t.name === "get_institution_overview"), "tool is not even offered");
});

test("flow: scope missing in token removes the tool", async () => {
  const p = new FakeProvider(() => ({ text: "hi", toolCalls: [] }));
  const { d } = deps(p);
  await runChat(d, { claims: claimsOf({ role: "student", scopes: ["tool:get_schedule"] }), token: "t", message: "hi" });
  assert.deepEqual(p.calls[0]!.tools.map((t) => t.name), ["get_schedule"]);
});

test("flow: model cannot change institution/user via arguments", async () => {
  const p = new FakeProvider((_r, n) => (n === 1 ? callTool("get_schedule", { institution_id: "11111111-1111-4111-8111-111111111111" }) : { text: "refused", toolCalls: [] }));
  const { d, gw } = deps(p);
  await runChat(d, { claims: claimsOf(), token: "t", message: "x" });
  assert.equal(gw.calls.length, 0);
  assert.match(JSON.stringify(p.calls[1]!.messages.at(-1)), /invalid_arguments/);
});

test("flow: PII is minimised towards provider and restored in the reply; tool results are cleaned", async () => {
  const gw = new FakeGateway();
  gw.reply = () => ({ teacher: "t@school.dz", phone: "0555123456", password_hash: "abc" });
  const p = new FakeProvider((_r, n) => (n === 1 ? callTool("get_schedule") : { text: "Contact [EMAIL_2] / [PHONE_1]", toolCalls: [] }));
  const { d } = deps(p, gw);
  const out = await runChat(d, { claims: claimsOf(), token: "t", message: "mail me at boss@school.dz" });
  const sent = JSON.stringify(p.calls);
  assert.doesNotMatch(sent, /boss@school\.dz|t@school\.dz|0555123456|"abc"/);
  assert.match(sent, /\[EMAIL_1\]/);
  assert.equal(out.reply, "Contact t@school.dz / 0555123456");
});

test("flow: draft_announcement returns an unpublished draft and calls no gateway", async () => {
  const p = new FakeProvider((_r, n) => (n === 1 ? callTool("draft_announcement", { title: "Holiday", body: "Closed Sunday" }) : { text: "Draft ready (not published)", toolCalls: [] }));
  const { d, gw } = deps(p);
  const out = await runChat(d, { claims: claimsOf(), token: "t", message: "draft" });
  assert.equal(out.drafts.length, 1);
  assert.equal(out.drafts[0]!.published, false);
  assert.equal(gw.calls.length, 0);
});

test("flow: sensitive tool is never executed, it becomes a pending approval owned by the user", async () => {
  const sensitive = { name: "delete_student", description: "x", roles: ["institution_admin"] as const, domains: ["administration"] as const, sensitive: true, kind: "gateway" as const, args: {} };
  TOOLS.push(sensitive as any);
  try {
    const p = new FakeProvider((_r, n) => (n === 1 ? callTool("delete_student") : { text: "needs approval", toolCalls: [] }));
    const { d, gw } = deps(p);
    const agentsMod = await import("../src/agents.ts");
    agentsMod.AGENTS.institution_admin.tools = [...agentsMod.AGENTS.institution_admin.tools, "delete_student"] as any;
    const out = await runChat(d, { claims: claimsOf({ scopes: [...ALL_SCOPES, "tool:delete_student"] }), token: "t", message: "delete student" });
    assert.equal(gw.calls.length, 0);
    assert.equal(out.pendingApprovals.length, 1);
    await assert.rejects(d.approvals.approve(out.pendingApprovals[0]!.id, "intruder", INST), (e: any) => e.status === 403);
    assert.ok((await d.approvals.approve(out.pendingApprovals[0]!.id, USER, INST)).action === "delete_student");
  } finally {
    TOOLS.pop();
    const a = (await import("../src/agents.ts")).AGENTS.institution_admin; a.tools = a.tools.filter((t) => t !== "delete_student");
  }
});

test("flow: budget exceeded -> 504 and nothing is saved; client abort -> nothing saved", async () => {
  const slow = new FakeProvider(() => ({ text: "", toolCalls: [] }));
  slow.complete = (req) => new Promise((_, rej) => req.signal.addEventListener("abort", () => rej(new Error("aborted"))));
  const { d, audit } = deps(slow);
  d.budgetMs = 50;
  await assert.rejects(runChat(d, { claims: claimsOf(), token: "t", message: "x", conversationId: "11111111-1111-4111-8111-111111111111" }), (e: any) => e.status === 504);
  assert.deepEqual(await d.conversations.load("11111111-1111-4111-8111-111111111111", USER, INST), []);
  const ac = new AbortController();
  d.budgetMs = 5000;
  const pr = runChat(d, { claims: claimsOf(), token: "t", message: "x", signal: ac.signal });
  setTimeout(() => ac.abort(), 20);
  await assert.rejects(pr, (e: any) => e.code === "client_aborted");
  assert.ok(audit.list().some((e) => e.event === "chat_failed" && (e.detail as any).code === "client_aborted"));
});

test("flow: conversations are bound to owner + institution", async () => {
  const p = new FakeProvider(() => ({ text: "hello", toolCalls: [] }));
  const { d } = deps(p);
  const id = "22222222-2222-4222-8222-222222222222";
  await runChat(d, { claims: claimsOf(), token: "t", message: "hi", conversationId: id });
  assert.equal((await d.conversations.load(id, USER, INST)).length, 2);
  assert.deepEqual(await d.conversations.load(id, "someone-else", INST), []);
  assert.deepEqual(await d.conversations.load(id, USER, "other-inst"), []);
});

test("providers: request shaping and response parsing (Anthropic + OpenAI-compatible)", async () => {
  const sent: any[] = [];
  const mk = (body: unknown): typeof fetch => (async (url: any, init: any) => { sent.push({ url: String(url), headers: init.headers, body: JSON.parse(init.body) }); return new Response(JSON.stringify(body), { status: 200 }); }) as any;
  const req = { system: "S", signal: new AbortController().signal, tools: [{ name: "get_schedule", description: "d", inputSchema: { type: "object" } }], messages: [{ role: "user" as const, content: "hi" }, { role: "assistant" as const, content: "", toolCalls: [{ id: "a", name: "get_schedule", input: {} }] }, { role: "tool" as const, toolCallId: "a", name: "get_schedule", content: "{}" }] };
  const a = new AnthropicProvider({ apiKey: "k", model: "m", fetchFn: mk({ content: [{ type: "text", text: "yo" }, { type: "tool_use", id: "z", name: "get_schedule", input: { day_of_week: 1 } }] }) });
  const ra = await a.complete(req);
  assert.equal(sent[0].url, "https://api.anthropic.com/v1/messages");
  assert.equal(sent[0].headers["x-api-key"], "k");
  assert.equal(sent[0].body.messages.at(-1).content[0].type, "tool_result");
  assert.deepEqual(ra, { text: "yo", toolCalls: [{ id: "z", name: "get_schedule", input: { day_of_week: 1 } }] });
  const o = new OpenAiCompatibleProvider({ baseUrl: "http://localhost:11434/v1/", model: "m", fetchFn: mk({ choices: [{ message: { content: null, tool_calls: [{ id: "q", function: { name: "get_schedule", arguments: "{bad json" } }] } }] }) });
  const ro = await o.complete(req);
  assert.equal(sent[1].url, "http://localhost:11434/v1/chat/completions");
  assert.equal(sent[1].body.messages.at(-1).role, "tool");
  assert.deepEqual(ro.toolCalls[0]!.input, {}); // malformed arguments never crash
  const down = new AnthropicProvider({ apiKey: "k", model: "m", fetchFn: (async () => new Response("secret upstream body", { status: 500 })) as any });
  await assert.rejects(down.complete(req), (e: any) => e.code === "provider_error_500" && !/secret/.test(e.message));
});

test("gateway: bearer token forwarded, redirects refused, 403 mapped, bad tool name rejected", async () => {
  let seen: any;
  const g = new HttpGateway("https://platform.example/", (async (url: any, init: any) => { seen = { url: String(url), init }; return new Response("{}", { status: 200 }); }) as any);
  await g.call("get_schedule", {}, "TOK", new AbortController().signal);
  assert.equal(seen.url, "https://platform.example/api/ai/gateway/get_schedule");
  assert.equal(seen.init.headers.authorization, "Bearer TOK");
  assert.equal(seen.init.redirect, "error");
  await assert.rejects(g.call("../admin", {}, "T", new AbortController().signal), (e: any) => e.code === "invalid_tool");
  const denied = new HttpGateway("https://p", (async () => new Response("", { status: 403 })) as any);
  await assert.rejects(denied.call("get_schedule", {}, "T", new AbortController().signal), (e: any) => e instanceof HttpError && e.status === 403);
});

test("http: healthz independent of provider/gateway; auth, validation, rate limit, end-to-end", async () => {
  const p = new FakeProvider(() => ({ text: "ok", toolCalls: [] }));
  const broken: Gateway = { call: async () => { throw new Error("down"); } };
  const srv = createApp({ config: { publicKeyPem: PUBLIC_PEM, issuer: "insti-dz", audience: "insti-ai", ratePerHour: 2, budgetMs: 2000 }, provider: p, gateway: broken });
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  const post = (body: unknown, tok?: string, ct = "application/json") => fetch(`${base}/v1/chat`, { method: "POST", headers: { "content-type": ct, ...(tok ? { authorization: `Bearer ${tok}` } : {}) }, body: typeof body === "string" ? body : JSON.stringify(body) });
  try {
    assert.equal((await fetch(`${base}/healthz`)).status, 200);
    assert.equal((await post({ message: "hi" })).status, 401);
    assert.equal((await post({ message: "hi" }, "garbage")).status, 401);
    assert.equal((await post({ message: "" }, makeToken())).status, 400);
    assert.equal((await post("{not json", makeToken())).status, 400);
    assert.equal((await post({ message: "x".repeat(40_000) }, makeToken())).status, 413);
    assert.equal((await post({ message: "hi" }, makeToken(), "text/plain")).status, 415);
    assert.equal((await fetch(`${base}/v1/other`)).status, 404);
    const tok = makeToken();
    const ok = await post({ message: "hi" }, tok);
    assert.equal(ok.status, 200);
    assert.equal(((await ok.json()) as any).reply, "ok");
    assert.equal((await post({ message: "hi" }, tok)).status, 200);
    assert.equal((await post({ message: "hi" }, tok)).status, 429);
  } finally {
    srv.close();
  }
});
