import test, { after } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import { getAiConfig } from "../../src/server/ai/ai-config.server.ts";
import { AiHttpError, ROLE_TOOLS, issueAiToken, verifyAiToken, type AiClaims, type AiIdentity } from "../../src/server/ai/ai-token.server.ts";
import { loadAuthoritativeIdentity, type IdentityRepo } from "../../src/server/ai/ai-identity.server.ts";
import { handleAiChat, handleAiGateway, readCookie, type HttpDeps, type UserScope } from "../../src/server/ai/ai-http.server.ts";
import { runGatewayTool, parseToolInput, type Exec } from "../../src/server/ai/ai-gateway.server.ts";
import { sortRoleRows } from "../../src/lib/auth.shared.ts";
import { AGENTS } from "../src/agents.ts";
import { loadPublicKey, verifyToken } from "../src/token.ts";

const keepAlive = setInterval(() => {}, 1000);
after(() => clearInterval(keepAlive));

const kp = generateKeyPairSync("ed25519");
const PEM = kp.privateKey.export({ type: "pkcs8", format: "pem" }).toString();
const PUB = kp.publicKey.export({ type: "spki", format: "pem" }).toString();
const ENV = { AI_ENABLED: "true", AI_SERVICE_URL: "https://ai.internal.example", AI_TOKEN_PRIVATE_KEY: PEM.replace(/\n/g, "\\n") };
const CFG = getAiConfig(ENV)!;
const U = "11111111-1111-4111-8111-111111111111", I1 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", I2 = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", SID = "session-abcdef12";

/* ---- fakes ---- */
type Db = { session?: boolean; profile?: any; roles?: any[]; inst?: any; bypass?: boolean; rows?: Record<string, unknown>[]; execError?: Error };
function deps(db: Db = {}, over: Partial<HttpDeps> = {}) {
  const calls: { userId: string; sql: string[] }[] = [];
  const d: HttpDeps = {
    getConfig: () => CFG,
    verifySession: (t) => (t === "good" ? { userId: U, sessionId: SID } : t === "nosid" ? { userId: U, sessionId: null } : null),
    withUser: async <T>(userId: string, fn: (s: UserScope) => Promise<T>) => {
      const rec = { userId, sql: [] as string[] };
      calls.push(rec);
      const repo: IdentityRepo = {
        findActiveSession: async () => (db.session === false ? null : { id: SID }),
        findProfileById: async () => (db.profile === null ? null : db.profile ?? { id: U, institution_id: I1 }),
        getUserRoles: async () => db.roles ?? [{ role: "teacher", institution_id: I1 }],
        getInstitutionStatus: async () => (db.inst === null ? null : db.inst ?? { status: "active" }),
      };
      const exec: Exec = async (text) => {
        rec.sql.push(text);
        if (db.execError) throw db.execError;
        if (text.includes("rolbypassrls")) return [{ bypass: db.bypass ?? false }];
        if (text.includes("teaches_")) return [{ ok: true }];
        return db.rows ?? [];
      };
      return fn({ repo, exec });
    },
    sortRoleRows,
    ...over,
  };
  return { d, calls };
}
const chatReq = (body: unknown, headers: Record<string, string> = {}, cookie: string | null = "sdz_session_token=good") =>
  new Request("https://platform.example/api/ai/chat", { method: "POST", headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}), ...headers }, body: JSON.stringify(body) });
const serviceOk = (capture?: { auth?: string; body?: any }) => (async (_u: any, init: any) => {
  if (capture) { capture.auth = init.headers.authorization; capture.body = JSON.parse(init.body); }
  return new Response(JSON.stringify({ conversation_id: "c", reply: "hello", drafts: [], pending_approvals: [], internal_debug: "x" }), { status: 200 });
}) as typeof fetch;
const tokenFor = (id: Partial<AiIdentity> = {}, nowMs?: number) => issueAiToken({ userId: U, institutionId: I1, role: "teacher", sessionId: SID, ...id }, CFG, nowMs);
const gwReq = (tool: string, token: string | null, body: unknown = {}) =>
  new Request(`https://platform.example/api/ai/gateway/${tool}`, { method: "POST", headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
const customToken = (over: Partial<AiClaims>) => {
  const now = Math.floor(Date.now() / 1000);
  const c: AiClaims = { iss: "insti-dz", aud: "insti-ai", sub: U, inst: I1, role: "teacher", sid: SID, scopes: ["tool:get_attendance_stats", "tool:get_my_results"], iat: now, exp: now + 120, ...over };
  const b = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const h = b({ alg: "EdDSA", typ: "JWT" }), p = b(c);
  return `${h}.${p}.${sign(null, Buffer.from(`${h}.${p}`), kp.privateKey).toString("base64url")}`;
};

/* ---- config: OFF by default ---- */
test("config: unavailable unless fully and validly configured", () => {
  assert.equal(getAiConfig({}), null);
  for (const k of Object.keys(ENV)) assert.equal(getAiConfig({ ...ENV, [k]: "" }), null, `missing ${k}`);
  assert.equal(getAiConfig({ ...ENV, AI_ENABLED: "false" }), null);
  assert.equal(getAiConfig({ ...ENV, AI_SERVICE_URL: "http://ai.example.com" }), null, "cleartext to remote host refused");
  assert.equal(getAiConfig({ ...ENV, AI_SERVICE_URL: "https://user:pw@ai.example.com" }), null);
  assert.equal(getAiConfig({ ...ENV, AI_SERVICE_URL: "not a url" }), null);
  assert.equal(getAiConfig({ ...ENV, AI_TOKEN_PRIVATE_KEY: "garbage" }), null);
  assert.equal(getAiConfig({ ...ENV, AI_TOKEN_PRIVATE_KEY: generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ type: "pkcs8", format: "pem" }).toString() }), null, "only Ed25519");
  assert.ok(getAiConfig({ ...ENV, AI_SERVICE_URL: "http://127.0.0.1:8787" }), "loopback http allowed");
  assert.equal(CFG.serviceUrl, "https://ai.internal.example");
});

/* ---- token ---- */
test("token: platform-issued token is accepted by the AI service verifier (cross-compatibility)", () => {
  const claims = verifyToken(tokenFor(), loadPublicKey(PUB), { audience: "insti-ai", issuer: "insti-dz" });
  assert.equal(claims.sub, U); assert.equal(claims.inst, I1); assert.equal(claims.role, "teacher");
  assert.ok(claims.exp - claims.iat <= 300);
  assert.deepEqual(claims.scopes.sort(), ROLE_TOOLS.teacher.map((t) => `tool:${t}`).sort());
});
test("token: ROLE_TOOLS in the platform equals the agents' tools in the service", () => {
  for (const role of ["institution_admin", "teacher", "student"] as const) assert.deepEqual([...ROLE_TOOLS[role]].sort(), [...AGENTS[role].tools].sort(), role);
});
test("token: tampering, expiry, wrong audience, wrong key rejected by the platform verifier", () => {
  const ok = tokenFor();
  assert.equal(verifyAiToken(ok, CFG).sub, U);
  const [h, p, s] = ok.split(".");
  const forged = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(p!, "base64url").toString()), role: "institution_admin" })).toString("base64url");
  assert.throws(() => verifyAiToken(`${h}.${forged}.${s}`, CFG), /unauthorized_signature/);
  assert.throws(() => verifyAiToken(tokenFor({}, Date.now() - 400_000), CFG), /unauthorized_expired/);
  assert.throws(() => verifyAiToken(ok, { ...CFG, audience: "x" }), /unauthorized_audience/);
  const other = generateKeyPairSync("ed25519").privateKey.export({ type: "pkcs8", format: "pem" }).toString();
  assert.throws(() => verifyAiToken(ok, { ...CFG, privateKeyPem: other }), /unauthorized_signature/);
  assert.throws(() => verifyAiToken(customToken({ role: "platform_admin" as any }), CFG), /unauthorized_role/);
});

/* ---- identity re-check ---- */
test("identity: role and institution come from the DB; inactive/unsupported are refused", async () => {
  const mk = (db: Db) => { const { d } = deps(db); let repo!: IdentityRepo; return d.withUser(U, async (s) => { repo = s.repo; return 0; }).then(() => repo); };
  const id = await loadAuthoritativeIdentity(await mk({ roles: [{ role: "teacher", institution_id: I1 }, { role: "student", institution_id: I1 }] }), U, SID, sortRoleRows);
  assert.deepEqual([id.role, id.institutionId], ["teacher", I1]);
  await assert.rejects(loadAuthoritativeIdentity(await mk({ session: false }), U, SID, sortRoleRows), (e: any) => e.status === 401);
  await assert.rejects(loadAuthoritativeIdentity(await mk({ profile: null }), U, SID, sortRoleRows), (e: any) => e.status === 401);
  await assert.rejects(loadAuthoritativeIdentity(await mk({ roles: [{ role: "platform_admin", institution_id: null }] }), U, SID, sortRoleRows), (e: any) => e.code === "role_not_supported");
  await assert.rejects(loadAuthoritativeIdentity(await mk({ inst: { status: "suspended" } }), U, SID, sortRoleRows), (e: any) => e.code === "institution_inactive");
  await assert.rejects(loadAuthoritativeIdentity(await mk({ inst: { status: "expired" } }), U, SID, sortRoleRows), (e: any) => e.code === "institution_inactive");
  await assert.rejects(loadAuthoritativeIdentity(await mk({ roles: [{ role: "teacher", institution_id: null }], profile: { id: U, institution_id: null } }), U, SID, sortRoleRows), (e: any) => e.code === "no_institution");
});

/* ---- /api/ai/chat ---- */
test("chat: feature OFF by default => 503 ai_unavailable, nothing else touched", async () => {
  const { d, calls } = deps({}, { getConfig: () => null });
  const res = await handleAiChat(chatReq({ message: "hi" }), d);
  assert.equal(res.status, 503);
  assert.deepEqual(await res.json(), { error: "ai_unavailable" });
  assert.equal(calls.length, 0);
});
test("chat: auth, content-type, origin and body validation", async () => {
  const { d } = deps({}, { fetchFn: serviceOk() });
  assert.equal((await handleAiChat(chatReq({ message: "hi" }, {}, null), d)).status, 401);
  assert.equal((await handleAiChat(chatReq({ message: "hi" }, {}, "sdz_session_token=bad"), d)).status, 401);
  assert.equal((await handleAiChat(chatReq({ message: "hi" }, {}, "sdz_session_token=nosid"), d)).status, 401);
  assert.equal((await handleAiChat(chatReq({ message: "hi" }, { "content-type": "text/plain" }), d)).status, 415);
  assert.equal((await handleAiChat(chatReq({ message: "hi" }, { origin: "https://evil.example" }), d)).status, 403);
  assert.equal((await handleAiChat(chatReq({ message: "hi" }, { origin: "https://platform.example" }), d)).status, 200);
  assert.equal((await handleAiChat(chatReq({ message: "" }), d)).status, 400);
  assert.equal((await handleAiChat(chatReq({ message: "x".repeat(5000) }), d)).status, 400);
  assert.equal((await handleAiChat(chatReq({ message: "hi", conversation_id: "../etc" }), d)).status, 400);
  assert.equal((await handleAiChat(new Request("https://p/api/ai/chat", { method: "GET" }), d)).status, 405);
});
test("chat: revoked session in DB => 401 even though the cookie signature is valid", async () => {
  const { d } = deps({ session: false }, { fetchFn: serviceOk() });
  assert.equal((await handleAiChat(chatReq({ message: "hi" }), d)).status, 401);
});
test("chat: token sent to the service carries DB-verified identity and the service accepts it", async () => {
  const cap: any = {};
  const { d, calls } = deps({ roles: [{ role: "student", institution_id: I2 }], profile: { id: U, institution_id: I2 } }, { fetchFn: serviceOk(cap) });
  const res = await handleAiChat(chatReq({ message: "my results?", conversation_id: "22222222-2222-4222-8222-222222222222" }), d);
  assert.equal(res.status, 200);
  const body = await res.json() as any;
  assert.deepEqual(Object.keys(body).sort(), ["conversation_id", "drafts", "pending_approvals", "reply"], "unknown upstream fields are dropped");
  const claims = verifyToken(cap.auth.replace("Bearer ", ""), loadPublicKey(PUB), { audience: "insti-ai", issuer: "insti-dz" });
  assert.deepEqual([claims.role, claims.inst, claims.sid], ["student", I2, SID]);
  assert.equal(calls[0]!.userId, U);
});
test("chat: any service failure => 503 ai_unavailable with no internal detail", async () => {
  for (const f of [
    (async () => { throw new Error("connect ECONNREFUSED 10.0.0.5:8787 secret-host"); }) as typeof fetch,
    (async () => new Response("stack trace at /app/secret.ts", { status: 500 })) as typeof fetch,
    (async () => new Response("{}", { status: 401 })) as typeof fetch,
    (async () => new Response("<html>", { status: 200 })) as typeof fetch,
    (async () => new Response(JSON.stringify({ no: "reply" }), { status: 200 })) as typeof fetch,
  ]) {
    const res = await handleAiChat(chatReq({ message: "hi" }), deps({}, { fetchFn: f }).d);
    assert.equal(res.status, 503);
    assert.equal(await res.text(), JSON.stringify({ error: "ai_unavailable" }));
  }
  assert.equal((await handleAiChat(chatReq({ message: "hi" }), deps({}, { fetchFn: (async () => new Response("{}", { status: 429 })) as typeof fetch }).d)).status, 429);
  const dbDown = deps({}, { withUser: async () => { throw new Error("password authentication failed for user sdz_app_user"); } });
  const r = await handleAiChat(chatReq({ message: "hi" }), dbDown.d);
  assert.equal(r.status, 503); assert.doesNotMatch(await r.text(), /password|sdz_app_user/);
});

/* ---- /api/ai/gateway ---- */
test("gateway: OFF by default, unknown tool, missing/invalid bearer, missing scope", async () => {
  assert.equal((await handleAiGateway(gwReq("get_schedule", tokenFor()), "get_schedule", deps({}, { getConfig: () => null }).d)).status, 503);
  const { d } = deps();
  assert.equal((await handleAiGateway(gwReq("platform_help", tokenFor()), "platform_help", d)).status, 404, "local tools have no gateway endpoint");
  assert.equal((await handleAiGateway(gwReq("get_schedule", null), "get_schedule", d)).status, 401);
  assert.equal((await handleAiGateway(gwReq("get_schedule", "a.b.c"), "get_schedule", d)).status, 401);
  assert.equal((await handleAiGateway(gwReq("get_schedule", tokenFor({}, Date.now() - 400_000)), "get_schedule", d)).status, 401);
  assert.equal((await handleAiGateway(gwReq("get_my_results", tokenFor()), "get_my_results", d)).status, 403, "teacher token has no get_my_results scope");
});
test("gateway: queries run under withRlsDbClient(user from token) and only after DB re-check", async () => {
  const { d, calls } = deps({ rows: [{ status: "present", records: 3, minutes_late_total: 0 }] });
  const res = await handleAiGateway(gwReq("get_attendance_stats", tokenFor()), "get_attendance_stats", d);
  assert.equal(res.status, 200);
  assert.equal(((await res.json()) as any).data.total_records, 3);
  assert.equal(calls.length, 1); assert.equal(calls[0]!.userId, U);
  assert.ok(calls[0]!.sql[0]!.includes("rolbypassrls"), "RLS-enforcement guard runs first");
});
test("gateway: token claims that disagree with the DB are refused (stale role / other institution)", async () => {
  const stale = await handleAiGateway(gwReq("get_attendance_stats", tokenFor({ role: "institution_admin" })), "get_attendance_stats", deps({ roles: [{ role: "teacher", institution_id: I1 }] }).d);
  assert.equal(stale.status, 403);
  const other = await handleAiGateway(gwReq("get_attendance_stats", tokenFor({ institutionId: I2 })), "get_attendance_stats", deps({ roles: [{ role: "teacher", institution_id: I1 }] }).d);
  assert.equal(other.status, 403);
  assert.equal((await handleAiGateway(gwReq("get_attendance_stats", tokenFor()), "get_attendance_stats", deps({ session: false }).d)).status, 401);
  assert.equal((await handleAiGateway(gwReq("get_attendance_stats", tokenFor()), "get_attendance_stats", deps({ inst: { status: "suspended" } }).d)).status, 403);
});
test("gateway: role is enforced even with a (forged-scope) token; the model cannot pass identity", async () => {
  const studentTok = customToken({ role: "student", scopes: ["tool:get_attendance_stats"] });
  const r = await handleAiGateway(gwReq("get_attendance_stats", studentTok), "get_attendance_stats", deps({ roles: [{ role: "student", institution_id: I1 }] }).d);
  assert.equal(r.status, 403);
  for (const body of [{ institution_id: I2 }, { user_id: U }, { role: "institution_admin" }, { group_id: "x'; drop table y;--" }]) {
    const res = await handleAiGateway(gwReq("get_attendance_stats", tokenFor(), body), "get_attendance_stats", deps().d);
    assert.equal(res.status, 400, JSON.stringify(body));
  }
  assert.equal((await handleAiGateway(gwReq("get_attendance_stats", tokenFor(), { from: "2020-01-01", to: "2026-01-01" }), "get_attendance_stats", deps().d)).status, 400, "range > 366 days");
});
test("gateway: teacher out-of-scope group => 403; DB/driver errors never leak; RLS-bypass role => 503", async () => {
  const noScope = deps();
  const orig = noScope.d.withUser;
  noScope.d.withUser = (u, fn) => orig(u, (s) => fn({ repo: s.repo, exec: async (t, v) => (t.includes("teaches_group") ? [{ ok: false }] : s.exec(t, v)) }));
  const res = await handleAiGateway(gwReq("get_attendance_stats", tokenFor(), { group_id: "33333333-3333-4333-8333-333333333333" }), "get_attendance_stats", noScope.d);
  assert.equal(res.status, 403); assert.deepEqual(await res.json(), { error: "out_of_scope" });
  const leak = await handleAiGateway(gwReq("get_schedule", tokenFor()), "get_schedule", deps({ execError: new Error('relation "public.secret_table" does not exist at 10.1.2.3') }).d);
  assert.equal(leak.status, 503); assert.equal(await leak.text(), JSON.stringify({ error: "ai_unavailable" }));
  const bypass = await handleAiGateway(gwReq("get_schedule", tokenFor()), "get_schedule", deps({ bypass: true }).d);
  assert.equal(bypass.status, 503);
});

/* ---- misc ---- */
test("gateway tools: every query binds the institution (base 5 tools); every query binds the institution from the verified identity", async () => {
  assert.throws(() => parseToolInput("get_schedule", { day_of_week: 9 }));
  const seen: { text: string; values: unknown[] }[] = [];
  const exec: Exec = async (text, values) => { seen.push({ text, values }); return text.includes("rolbypassrls") ? [{ bypass: false }] : []; };
  const admin: AiIdentity = { userId: U, institutionId: I1, role: "institution_admin", sessionId: SID };
  const student: AiIdentity = { ...admin, role: "student" };
  await runGatewayTool("get_institution_overview", admin, {}, exec);
  await runGatewayTool("get_attendance_stats", admin, {}, exec);
  await runGatewayTool("get_results_stats", admin, {}, exec);
  await runGatewayTool("get_schedule", admin, {}, exec);
  await runGatewayTool("get_my_results", student, {}, exec);
  await runGatewayTool("get_schedule", student, {}, exec);
  for (const q of seen.filter((s) => !s.text.includes("rolbypassrls"))) {
    assert.match(q.text, /institution_id = \$1::uuid/);
    assert.equal(q.values[0], I1);
    assert.doesNotMatch(q.text, /;|--/);
  }
  await assert.rejects(runGatewayTool("get_my_results", { ...admin }, {}, exec), (e: any) => e.status === 403);
  await assert.rejects(runGatewayTool("get_institution_overview", { ...admin, role: "teacher" }, {}, exec), (e: any) => e.status === 403);
});
test("cookie parser", () => {
  assert.equal(readCookie("a=1; sdz_session_token=tok%20en; b=2", "sdz_session_token"), "tok en");
  assert.equal(readCookie(null, "x"), null);
});
