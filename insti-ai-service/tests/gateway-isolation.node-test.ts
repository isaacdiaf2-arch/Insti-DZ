/**
 * Runs the REAL gateway tool code (runGatewayTool) against a THROW-AWAY local PostgreSQL that has the platform's
 * migrations 0001-0011 applied, using exactly what withRlsDbClient does: role sdz_app_user (NOBYPASSRLS) + a
 * transaction with set_config('app.current_user_id', <user>, true).
 * Opt-in: PG_ISOLATION=1 PGHOST=127.0.0.1 PGPORT=... PGUSER=postgres node --test tests/gateway-isolation.node-test.ts
 * Not executed through the real `postgres` driver (not installable here); the SQL and RLS are the real ones.
 */
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { runGatewayTool, type Exec } from "../../src/server/ai/ai-gateway.server.ts";
import type { AiIdentity, AiRole } from "../../src/server/ai/ai-token.server.ts";

const enabled = process.env.PG_ISOLATION === "1" && ["127.0.0.1", "localhost"].includes(process.env.PGHOST ?? "");
const DB = `gwiso_${process.pid}`;
const ROOT = join(import.meta.dirname, "..", "..");
const psql = (db: string, sql: string) => execFileSync("psql", ["-X", "-q", "-tA", "-v", "ON_ERROR_STOP=1", "-d", db, "-f", "-"], { encoding: "utf8", input: sql, stdio: ["pipe", "pipe", "pipe"] });
const lastJson = (out: string) => JSON.parse(out.trim().split("\n").filter((l) => l.startsWith("[")).pop() ?? "[]");

const id = (n: string) => { const h = createHash("md5").update(n).digest("hex"); return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`; };
const I1 = id("a1"), I2 = id("a2");
const ADMIN1 = id("ad1"), TA = id("ta"), TB = id("tb"), S1 = id("s1"), S3 = id("s3"), S4 = id("s4"), ADMIN2 = id("ad2"), T2 = id("t2"), S2 = id("s2");
const C1 = id("c1"), C1B = id("c1b"), C2 = id("c2"), LV1 = id("lv1"), LV2 = id("lv2"), LV3 = id("lv3");
const G1 = id("g1"), G2 = id("g2"), G3 = id("g3"), M1 = id("m1"), M2 = id("m2"), M3 = id("m3"), A1 = id("as1"), A2 = id("as2"), A3 = id("as3");

const lit = (v: unknown) => (v === null || v === undefined ? "NULL" : typeof v === "number" ? String(v) : `'${String(v).replace(/'/g, "''")}'`);
const inline = (text: string, values: unknown[]) => text.replace(/\$(\d+)/g, (_m, n) => lit(values[Number(n) - 1]));

/** Same transaction shape as withRlsDbClient(userId): RLS role + app.current_user_id for this transaction. */
function execAs(userId: string, role = "sdz_app_user"): Exec {
  return async (text, values) => {
    const q = inline(text, values);
    return lastJson(psql(DB, `begin;\nset local role ${role};\nselect set_config('app.current_user_id', '${userId}', true);\nselect coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb)::text from (${q}) t;\ncommit;\n`));
  };
}
const ident = (userId: string, institutionId: string, role: AiRole): AiIdentity => ({ userId, institutionId, role, sessionId: "session-12345678" });

before(() => {
  if (!enabled) return;
  execFileSync("psql", ["-X", "-q", "-d", "postgres", "-c", `create database ${DB}`]);
  const dir = join(ROOT, "migrations");
  for (const f of readdirSync(dir).filter((x) => /^00\d\d_.*\.sql$/.test(x)).sort()) execFileSync("psql", ["-X", "-q", "-v", "ON_ERROR_STOP=1", "-d", DB, "-f", join(dir, f)]);
  // OBSERVED PLATFORM CONDITION (not changed by this work): after migrations 0001-0011, the SECURITY DEFINER helpers
  // (is_platform_admin, has_role, ...) are owned by sdz_schema_owner, which is NOBYPASSRLS and owns none of the tables
  // they read, so RLS re-applies inside them and recurses ("stack depth limit exceeded"). To test the INTENDED design
  // ("trusted function owner") in this throw-away database only, the owner is given BYPASSRLS. Verify on Neon.
  psql(DB, "alter role sdz_schema_owner bypassrls;");
  const prof = (i: string, inst: string, n: string) => `insert into public.profiles(id,email,first_name,last_name,totp_enabled,institution_id) values ('${i}','${n}@x.dz','${n}','Test',false,'${inst}');`;
  const role = (u: string, r: string, inst: string) => `insert into public.user_roles(user_id,role,institution_id) values ('${u}','${r}','${inst}');`;
  const now = "now()";
  psql(DB, `
    insert into public.institutions(id,commune,email,is_trial,name,phone,status,type,wilaya) values
      ('${I1}','c','i1@x.dz',false,'Inst One','0','active','institute','w'),('${I2}','c','i2@x.dz',false,'Inst Two','0','active','institute','w');
    ${prof(ADMIN1, I1, "admin1")}${prof(TA, I1, "teachera")}${prof(TB, I1, "teacherb")}${prof(S1, I1, "student1")}${prof(S3, I1, "student3")}${prof(S4, I1, "student4")}
    ${prof(ADMIN2, I2, "admin2")}${prof(T2, I2, "teacher2")}${prof(S2, I2, "student2")}
    ${role(ADMIN1, "institution_admin", I1)}${role(TA, "teacher", I1)}${role(TB, "teacher", I1)}${role(S1, "student", I1)}${role(S3, "student", I1)}${role(S4, "student", I1)}
    ${role(ADMIN2, "institution_admin", I2)}${role(T2, "teacher", I2)}${role(S2, "student", I2)}
    insert into public.classes(id,institution_id,name) values ('${C1}','${I1}','Class 1'),('${C1B}','${I1}','Class 1B'),('${C2}','${I2}','Class 2');
    insert into public.academic_levels(id,archived,institution_id,name,order_index,updated_at) values
      ('${LV1}',false,'${I1}','L1',1,${now}),('${LV2}',false,'${I1}','L2',2,${now}),('${LV3}',false,'${I2}','L3',1,${now});
    insert into public.groups(id,archived,class_id,institution_id,level_id,name,updated_at) values
      ('${G1}',false,'${C1}','${I1}','${LV1}','G1',${now}),('${G2}',false,'${C1B}','${I1}','${LV2}','G2',${now}),('${G3}',false,'${C2}','${I2}','${LV3}','G3',${now});
    insert into public.modules(id,archived,coefficient,institution_id,level_id,name,teacher_id,updated_at) values
      ('${M1}',false,2,'${I1}','${LV1}','Math','${TA}',${now}),('${M2}',false,1,'${I1}','${LV2}','Physics','${TB}',${now}),('${M3}',false,1,'${I2}','${LV3}','Other','${T2}',${now});
    insert into public.enrollments(class_id,institution_id,student_id) values ('${C1}','${I1}','${S1}'),('${C1}','${I1}','${S4}'),('${C1B}','${I1}','${S3}'),('${C2}','${I2}','${S2}');
    insert into public.group_memberships(group_id,institution_id,student_id) values ('${G1}','${I1}','${S1}'),('${G1}','${I1}','${S4}'),('${G2}','${I1}','${S3}'),('${G3}','${I2}','${S2}');
    insert into public.assessments(id,institution_id,kind,max_score,module_id,group_id,teacher_id,published,results_published,title,updated_at,weight,held_on) values
      ('${A1}','${I1}','exam',20,'${M1}','${G1}','${TA}',true,true,'Math exam',${now},1,current_date),
      ('${A2}','${I1}','exam',20,'${M2}','${G2}','${TB}',true,false,'Physics exam',${now},1,current_date),
      ('${A3}','${I2}','exam',20,'${M3}','${G3}','${T2}',true,true,'Other exam',${now},1,current_date);
    insert into public.results(assessment_id,institution_id,score,student_id,updated_at) values
      ('${A1}','${I1}',15,'${S1}',${now}),('${A1}','${I1}',9,'${S3}',${now}),('${A1}','${I1}',11,'${S4}',${now}),('${A2}','${I1}',12,'${S3}',${now}),('${A3}','${I2}',18,'${S2}',${now});
    insert into public.attendance_records(institution_id,group_id,class_id,minutes_late,period_index,session_date,status,student_id,updated_at,recorded_by) values
      ('${I1}','${G1}','${C1}',0,1,current_date,'present','${S1}',${now},'${TA}'),
      ('${I1}','${G1}','${C1}',0,2,current_date,'absent','${S1}',${now},'${TA}'),
      ('${I1}','${G2}','${C1B}',0,1,current_date,'absent','${S3}',${now},'${TB}'),
      ('${I2}','${G3}','${C2}',0,1,current_date,'absent','${S2}',${now},'${T2}');
    insert into public.schedules(archived,class_id,day_of_week,institution_id,period_index,start_time,teacher_id,updated_at,label) values
      (false,'${C1}',1,'${I1}',1,'08:00','${TA}',${now},'S-C1-TA'),(false,'${C1B}',1,'${I1}',2,'09:00','${TB}',${now},'S-C1B-TB'),(false,'${C2}',1,'${I2}',1,'08:00','${T2}',${now},'S-C2-T2');
  `);
});
after(() => {
  if (enabled) try { execFileSync("psql", ["-X", "-q", "-d", "postgres", "-c", `drop database if exists ${DB}`]); } catch { /* best effort */ }
});

const t = (name: string, fn: () => Promise<void>) => test(name, { skip: !enabled && "set PG_ISOLATION=1 and PGHOST=127.0.0.1 (throw-away local PostgreSQL)" }, fn);
const labels = (r: any) => r.entries.map((e: any) => e.label).sort();

t("RLS guard: connection role is not a bypass role; a superuser connection is refused", async () => {
  await runGatewayTool("get_institution_overview", ident(ADMIN1, I1, "institution_admin"), {}, execAs(ADMIN1));
  await assert.rejects(runGatewayTool("get_institution_overview", ident(ADMIN1, I1, "institution_admin"), {}, execAs(ADMIN1, "postgres")), (e: any) => e.code === "rls_not_enforced");
});
t("institution isolation: each admin sees only their own institution", async () => {
  const a: any = await runGatewayTool("get_institution_overview", ident(ADMIN1, I1, "institution_admin"), {}, execAs(ADMIN1));
  const b: any = await runGatewayTool("get_institution_overview", ident(ADMIN2, I2, "institution_admin"), {}, execAs(ADMIN2));
  assert.deepEqual([a.students, a.teachers, a.classes, a.active_groups], [3, 2, 2, 2]);
  assert.deepEqual([b.students, b.teachers, b.classes, b.active_groups], [1, 1, 1, 1]);
});
t("institution isolation: admin of I1 forced onto I2's id still gets nothing from I2 (RLS + explicit filter)", async () => {
  const leak: any = await runGatewayTool("get_attendance_stats", ident(ADMIN1, I2, "institution_admin"), {}, execAs(ADMIN1));
  assert.equal(leak.total_records, 0);
  const sched: any = await runGatewayTool("get_schedule", ident(ADMIN1, I2, "institution_admin"), {}, execAs(ADMIN1));
  assert.deepEqual(sched.entries, []);
  const res: any = await runGatewayTool("get_results_stats", ident(ADMIN1, I2, "institution_admin"), {}, execAs(ADMIN1));
  assert.deepEqual(res.assessments, []);
});
t("admin: attendance and results totals are correct per institution", async () => {
  const a: any = await runGatewayTool("get_attendance_stats", ident(ADMIN1, I1, "institution_admin"), {}, execAs(ADMIN1));
  assert.equal(a.total_records, 3);
  assert.deepEqual(a.by_status.map((s: any) => [s.status, s.records]), [["absent", 2], ["present", 1]]);
  const r: any = await runGatewayTool("get_results_stats", ident(ADMIN1, I1, "institution_admin"), {}, execAs(ADMIN1));
  assert.deepEqual(r.assessments.map((x: any) => x.title).sort(), ["Math exam", "Physics exam"]);
});
t("teacher isolation: teacher A only sees own modules/groups; teacher B only theirs", async () => {
  const ta: any = await runGatewayTool("get_attendance_stats", ident(TA, I1, "teacher"), {}, execAs(TA));
  assert.equal(ta.total_records, 2);
  const tb: any = await runGatewayTool("get_attendance_stats", ident(TB, I1, "teacher"), {}, execAs(TB));
  assert.equal(tb.total_records, 1);
  const ra: any = await runGatewayTool("get_results_stats", ident(TA, I1, "teacher"), {}, execAs(TA));
  assert.deepEqual(ra.assessments.map((x: any) => x.title), ["Math exam"]);
  const rb: any = await runGatewayTool("get_results_stats", ident(TB, I1, "teacher"), {}, execAs(TB));
  assert.deepEqual(rb.assessments.map((x: any) => x.title), ["Physics exam"]);
});
t("teacher scope: asking for another teacher's group/module/assessment => 403 out_of_scope; cross-institution too", async () => {
  const A = ident(TA, I1, "teacher"), run = (tool: any, args: any) => runGatewayTool(tool, A, args, execAs(TA));
  await assert.rejects(run("get_attendance_stats", { group_id: G2 }), (e: any) => e.status === 403 && e.code === "out_of_scope");
  await assert.rejects(run("get_attendance_stats", { group_id: G3 }), (e: any) => e.status === 403);
  await assert.rejects(run("get_results_stats", { module_id: M2 }), (e: any) => e.status === 403);
  await assert.rejects(run("get_results_stats", { assessment_id: A2 }), (e: any) => e.status === 403);
  await assert.rejects(run("get_results_stats", { assessment_id: A3 }), (e: any) => e.status === 403);
  const own: any = await run("get_results_stats", { assessment_id: A1 });
  assert.equal(own.assessments[0].results_count, 3);
});
t("student isolation: own published results only; other student's and unpublished results never appear", async () => {
  const s1: any = await runGatewayTool("get_my_results", ident(S1, I1, "student"), {}, execAs(S1));
  assert.deepEqual(s1.results.map((r: any) => [r.title, r.score]), [["Math exam", 15]]);
  const s4: any = await runGatewayTool("get_my_results", ident(S4, I1, "student"), {}, execAs(S4));
  assert.deepEqual(s4.results.map((r: any) => [r.title, r.score]), [["Math exam", 11]], "own result only; classmate's 15 never shown");
  const s3: any = await runGatewayTool("get_my_results", ident(S3, I1, "student"), {}, execAs(S3));
  assert.deepEqual(s3.results, [], "Math exam belongs to another group (hidden by RLS); own Physics result is not published (hidden by explicit filter)");
  const s2: any = await runGatewayTool("get_my_results", ident(S2, I2, "student"), {}, execAs(S2));
  assert.deepEqual(s2.results.map((r: any) => r.score), [18]);
  const forged: any = await runGatewayTool("get_my_results", ident(S1, I2, "student"), {}, execAs(S1));
  assert.deepEqual(forged.results, [], "student cannot read results by claiming another institution");
});
t("schedule audience: student sees own class, teacher own lessons, admin all of own institution", async () => {
  assert.deepEqual(labels(await runGatewayTool("get_schedule", ident(S1, I1, "student"), {}, execAs(S1))), ["S-C1-TA"]);
  assert.deepEqual(labels(await runGatewayTool("get_schedule", ident(S3, I1, "student"), {}, execAs(S3))), ["S-C1B-TB"]);
  assert.deepEqual(labels(await runGatewayTool("get_schedule", ident(TA, I1, "teacher"), {}, execAs(TA))), ["S-C1-TA"]);
  assert.deepEqual(labels(await runGatewayTool("get_schedule", ident(ADMIN1, I1, "institution_admin"), {}, execAs(ADMIN1))), ["S-C1-TA", "S-C1B-TB"]);
  assert.deepEqual(labels(await runGatewayTool("get_schedule", ident(ADMIN2, I2, "institution_admin"), {}, execAs(ADMIN2))), ["S-C2-T2"]);
});
t("RLS is the second line: with NO app.current_user_id set, the same queries return nothing", async () => {
  const noUser: Exec = async (text, values) => lastJson(psql(DB, `begin;\nset local role sdz_app_user;\nselect coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb)::text from (${inline(text, values)}) t;\ncommit;\n`));
  // Fails closed: either an empty result or an error, never data.
  const r: any = await runGatewayTool("get_attendance_stats", ident(ADMIN1, I1, "institution_admin"), {}, noUser).catch(() => ({ total_records: 0 }));
  assert.equal(r.total_records, 0);
});
