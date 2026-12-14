import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { loadPublicKey, verifyToken } from "../src/token.ts";
import { PiiMap } from "../src/redact.ts";
import { parseArgs } from "../src/validate.ts";
import { RateLimiter } from "../src/ratelimit.ts";
import { ApprovalEngine, MemoryApprovalStore } from "../src/approvals.ts";
import { allowedTools, TOOLS } from "../src/tools.ts";
import { AGENTS } from "../src/agents.ts";
import { PUBLIC_PEM, makeToken, keys, USER, INST, ALL_SCOPES } from "./helpers.ts";

const key = loadPublicKey(PUBLIC_PEM);
const opts = { audience: "insti-ai", issuer: "insti-dz" };
const code = (fn: () => unknown) => { try { fn(); } catch (e: any) { return e.code ?? e.message; } return "no_error"; };

test("token: valid token verifies", () => assert.equal(verifyToken(makeToken(), key, opts).sub, USER));
test("token: expired / tampered / wrong key / wrong alg / bad audience / too long / unsupported role", () => {
  const now = Math.floor(Date.now() / 1000);
  assert.equal(code(() => verifyToken(makeToken({ iat: now - 400, exp: now - 100 }), key, opts)), "unauthorized");
  const t = makeToken().split(".");
  const forged = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(t[1]!, "base64url").toString()), role: "platform_admin" })).toString("base64url");
  assert.equal(code(() => verifyToken(`${t[0]}.${forged}.${t[2]}`, key, opts)), "unauthorized");
  const other = generateKeyPairSync("ed25519");
  assert.throws(() => verifyToken(makeToken({}, { key: other.privateKey }), key, opts));
  assert.throws(() => verifyToken(makeToken({}, { alg: "none" }), key, opts));
  assert.throws(() => verifyToken(makeToken({ aud: "other" }), key, opts));
  assert.throws(() => verifyToken(makeToken({ iat: now, exp: now + 600 }), key, opts), /lifetime/);
  assert.throws(() => verifyToken(makeToken({ role: "platform_admin" as any }), key, opts), /role_not_supported/);
  assert.throws(() => verifyToken(makeToken({ role: "parent" as any }), key, opts));
  assert.throws(() => verifyToken("a.b", key, opts));
});
test("token: private key / RSA public keys are refused at load", () => {
  assert.throws(() => loadPublicKey(generateKeyPairSync("rsa", { modulusLength: 2048 }).publicKey.export({ type: "spki", format: "pem" }).toString()));
});

test("redact: email & phone restored locally, secrets never restored", () => {
  const m = new PiiMap();
  const r = m.redact("write to a.b@x.dz or call +213 555 12 34 56, password=hunter2 Bearer abcdefghijklmnop");
  assert.match(r, /\[EMAIL_1\]/); assert.match(r, /\[PHONE_1\]/);
  assert.doesNotMatch(r, /hunter2|abcdefghijklmnop|a\.b@x\.dz/);
  assert.equal(m.restore("ok [EMAIL_1] [PHONE_1] [REDACTED]"), "ok a.b@x.dz +213 555 12 34 56 [REDACTED]");
});
test("redact: uuids and scores are untouched; secret-named keys dropped", () => {
  const m = new PiiMap();
  const id = "01234567-89ab-4def-8123-456789abcdef";
  assert.equal(m.redact(`${id} score 15.5/20 on 2026-12-01`), `${id} score 15.5/20 on 2026-12-01`);
  assert.deepEqual(m.redactDeep({ password_hash: "x", n: { email: "a@b.co" } }), { password_hash: "[REDACTED]", n: { email: "[EMAIL_1]" } });
});

test("validate: strict, rejects institution_id / user_id smuggling", () => {
  const spec = { group_id: { type: "uuid", optional: true } } as const;
  assert.deepEqual(parseArgs(spec, {}), {});
  assert.throws(() => parseArgs(spec, { institution_id: INST }), /unknown argument/);
  assert.throws(() => parseArgs(spec, { user_id: USER }), /unknown argument/);
  assert.throws(() => parseArgs(spec, { group_id: "1 OR 1=1" }), /uuid/);
  assert.throws(() => parseArgs({ d: { type: "date" } }, { d: "2026-13-45" }), /YYYY-MM-DD/);
  assert.throws(() => parseArgs({ n: { type: "int", min: 0, max: 6 } }, { n: 9 }), /range/);
});

test("ratelimit: hourly cap, parallel cap, reservation is synchronous, window slides", () => {
  let now = 0;
  const l = new RateLimiter({ perHour: 3, maxInFlightPerUser: 2, maxInFlightGlobal: 10, now: () => now });
  const a = l.acquire("u"), b = l.acquire("u");
  assert.throws(() => l.acquire("u"), /parallel/); // 3rd while two are in flight
  a(); b(); b(); // double release is harmless
  l.acquire("u")();
  assert.throws(() => l.acquire("u"), /hourly/);
  now = 3_600_001;
  l.acquire("u")();
});

test("approvals: one-time, owner-only, institution-bound, expiring", async () => {
  let now = 1000;
  const e = new ApprovalEngine(new MemoryApprovalStore(), { ttlMs: 500, now: () => now });
  const p = await e.request({ ownerUserId: USER, institutionId: INST, action: "delete_student", summary: "s", payload: {} });
  await assert.rejects(e.approve(p.id, "someone-else", INST), (x: any) => x.status === 403);
  await assert.rejects(e.approve(p.id, USER, "other-inst"), (x: any) => x.status === 403);
  assert.equal((await e.approve(p.id, USER, INST)).id, p.id);
  await assert.rejects(e.approve(p.id, USER, INST), (x: any) => x.code === "approval_already_used");
  const q = await e.request({ ownerUserId: USER, institutionId: INST, action: "x", summary: "s", payload: {} });
  now += 501;
  await assert.rejects(e.approve(q.id, USER, INST), (x: any) => x.code === "approval_expired");
  await assert.rejects(e.approve("nope", USER, INST), (x: any) => x.status === 404);
  const r = await e.request({ ownerUserId: USER, institutionId: INST, action: "x", summary: "s", payload: {} });
  const results = await Promise.allSettled([e.approve(r.id, USER, INST), e.approve(r.id, USER, INST)]);
  assert.equal(results.filter((x) => x.status === "fulfilled").length, 1);
});

test("permissions: effective tools = agent ∩ role ∩ scope; no write tools exist in v1", () => {
  const names = (role: keyof typeof AGENTS, scopes = ALL_SCOPES) => allowedTools(AGENTS[role].tools, role, scopes).map((t) => t.name).sort();
  assert.deepEqual(names("student"), ["get_my_results", "get_schedule", "get_student_academic_summary", "get_student_attendance", "get_student_profile", "platform_help"]);
  assert.ok(!names("teacher").includes("get_institution_overview"));
  assert.ok(!names("teacher").includes("draft_announcement"));
  assert.ok(names("institution_admin").includes("draft_announcement"));
  assert.deepEqual(names("student", ["tool:get_schedule"]), ["get_schedule"]);
  assert.deepEqual(names("student", []), []);
  // the only sensitive tool needs an executor: without one it is invisible to the model
assert.deepEqual(TOOLS.filter((t) => t.sensitive).map((t) => t.name), ["send_notification"]);
  assert.ok(TOOLS.filter((t) => t.sensitive).every((t) => t.needsExecutor));
  assert.ok(!names("institution_admin").includes("send_notification"));
});
