/**
 * People tools (students/teachers): runs the REAL gateway code (runGatewayTool) against a throw-away local PostgreSQL with migrations 0001-0011.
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
const DB = `people_${process.pid}`;
const ROOT = join(import.meta.dirname, "..", "..");
const psql = (db: string, sql: string) => execFileSync("psql", ["-X", "-q", "-tA", "-v", "ON_ERROR_STOP=1", "-d", db, "-f", "-"], { encoding: "utf8", input: sql, stdio: ["pipe", "pipe", "pipe"] });
const lastJson = (out: string) => JSON.parse(out.trim().split("\n").filter((l) => l.startsWith("[")).pop() ?? "[]");

const id = (n: string) => { const h = createHash("md5").update(n).digest("hex"); return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`; };
const I1 = id("a1"), I2 = id("a2");
const ADMIN1 = id("ad1"), TA = id("ta"), TB = id("tb"), S1 = id("s1"), S3 = id("s3"), S4 = id("s4"), ADMIN2 = id("ad2"), T2 = id("t2"), S2 = id("s2");
const C1 = id("c1"), C1B = id("c1b"), C2 = id("c2"), LV1 = id("lv1"), LV2 = id("lv2"), LV3 = id("lv3");
const G1 = id("g1"), G2 = id("g2"), G3 = id("g3"), M1 = id("m1"), M2 = id("m2"), M3 = id("m3"), A1 = id("as1"), A2 = id("as2"), A3 = id("as3");
const S5 = id("s5"), S6 = id("s6"), S7 = id("s7"), SUB1 = id("sub1"), A4 = id("as4"), A5 = id("as5"), GHOST = id("ghost");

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
  // extra data for the people tools (S5: nothing at all; S6/S7: odd names for LIKE-escaping; more attendance and results for S1)
  psql(DB, `
    ${prof(S5, I1, "nodata")}${prof(S6, I1, "pct%x")}${prof(S7, I1, "un_der")}
    ${role(S5, "student", I1)}${role(S6, "student", I1)}${role(S7, "student", I1)}
    update public.profiles set last_name = 'Benali' where id = '${S1}';
    update public.profiles set first_name = 'Amine', last_name = 'Benali' where id = '${S1}';
    update public.profiles set first_name = 'Sara', last_name = 'Zerrouki' where id = '${S3}';
    update public.profiles set first_name = 'Amina', last_name = 'Haddad' where id = '${S4}';
    update public.profiles set first_name = 'Karim', last_name = 'Amrani' where id = '${TA}';
    update public.profiles set first_name = 'Lina', last_name = 'Saidi' where id = '${TB}';
    update public.profiles set first_name = 'Amine', last_name = 'Other' where id = '${S2}';
    update public.modules set hours = 40 where id = '${M1}';
    insert into public.subjects(id,institution_id,name,teacher_id,class_id) values ('${SUB1}','${I1}','Maths S','${TA}','${C1}');
    insert into public.group_memberships(group_id,institution_id,student_id) values ('${G1}','${I1}','${S6}');
    insert into public.attendance_records(institution_id,group_id,class_id,minutes_late,period_index,session_date,status,student_id,updated_at,recorded_by,reason) values
      ('${I1}','${G1}','${C1}',15,3,current_date,'late','${S1}',now(),'${TA}','bus'),
      ('${I1}','${G1}','${C1}',0,1,current_date - 1,'absent','${S1}',now(),'${TA}','medical note'),
      ('${I1}','${G1}','${C1}',0,2,current_date - 1,'present','${S1}',now(),'${TA}',null),
      ('${I1}','${G2}','${C1B}',0,4,current_date,'absent','${S1}',now(),'${TB}','other teacher record');
    insert into public.assessments(id,institution_id,kind,max_score,module_id,group_id,teacher_id,published,results_published,title,updated_at,weight,held_on) values
      ('${A4}','${I1}','quiz',10,'${M1}','${G1}','${TA}',true,false,'Math quiz (unpublished)',now(),1,current_date - 3),
      ('${A5}','${I1}','exam',20,'${M2}','${G1}','${TB}',true,true,'Physics for G1 by TB',now(),1,current_date - 5);
    insert into public.results(assessment_id,institution_id,score,student_id,updated_at,note) values
      ('${A4}','${I1}',8,'${S1}',now(),'teacher private note'),('${A5}','${I1}',10,'${S1}',now(),null);
  `);
});
after(() => {
  if (enabled) try { execFileSync("psql", ["-X", "-q", "-d", "postgres", "-c", `drop database if exists ${DB}`]); } catch { /* best effort */ }
});
const t = (name: string, fn: () => Promise<void>) => test(name, { skip: !enabled && "set PG_ISOLATION=1 and PGHOST=127.0.0.1 (throw-away local PostgreSQL)" }, fn);
const run = (tool: any, who: string, inst: string, role: AiRole, input: unknown = {}) => runGatewayTool(tool, ident(who, inst, role), input, execAs(who));
const notFound = (e: any) => e.status === 404 && e.code === "not_found";

// ---------------------------------------------------------------- students: search
t("search_students: admin finds by partial name, last-first order too, only within own institution", async () => {
  const r: any = await run("search_students", ADMIN1, I1, "institution_admin", { query: "benal" });
  assert.deepEqual(r.students.map((s: any) => s.student_id), [S1]);
  assert.deepEqual(Object.keys(r.students[0]).sort(), ["classes", "first_name", "last_name", "student_id"], "no email/phone in search");
  assert.deepEqual(r.students[0].classes, ["Class 1"]);
  assert.equal(((await run("search_students", ADMIN1, I1, "institution_admin", { query: "Benali Amine" })) as any).students.length, 1, "last first works too");
  // "Amine" also exists in institution 2 (student S2): never returned to institution 1
  const amine: any = await run("search_students", ADMIN1, I1, "institution_admin", { query: "amine" });
  assert.ok(!amine.students.some((s: any) => s.student_id === S2));
  const other: any = await run("search_students", ADMIN2, I2, "institution_admin", { query: "amine" });
  assert.deepEqual(other.students.map((s: any) => s.student_id), [S2]);
});
t("search_students: teacher only finds students of the groups they teach", async () => {
  const a: any = await run("search_students", TA, I1, "teacher", { query: "am" }); // Amine, Amina
  assert.deepEqual(a.students.map((s: any) => s.student_id).sort(), [S1, S4].sort());
  const b: any = await run("search_students", TB, I1, "teacher", { query: "zerrouki" });
  assert.deepEqual(b.students.map((s: any) => s.student_id), [S3]);
  const none: any = await run("search_students", TA, I1, "teacher", { query: "zerrouki" }); // S3 is TB's student
  assert.deepEqual(none.students, []);
  assert.equal(none.note, "no_match");
});
t("search_students: students cannot search; wildcards in the query are literal; limits and truncation", async () => {
  await assert.rejects(run("search_students", S1, I1, "student", { query: "ben" }), (e: any) => e.status === 403);
  assert.deepEqual(((await run("search_students", ADMIN1, I1, "institution_admin", { query: "%%" })) as any).students, [], "'%%' must not match everyone");
  assert.deepEqual(((await run("search_students", ADMIN1, I1, "institution_admin", { query: "un_der" })) as any).students.map((s: any) => s.student_id), [S7]);
  assert.deepEqual(((await run("search_students", ADMIN1, I1, "institution_admin", { query: "pct%x" })) as any).students.map((s: any) => s.student_id), [S6]);
  assert.deepEqual(((await run("search_students", ADMIN1, I1, "institution_admin", { query: "un.der" })) as any).students, []);
  const lim: any = await run("search_students", ADMIN1, I1, "institution_admin", { query: "test", limit: 2 });
  assert.equal(lim.students.length, 2);
  assert.equal(lim.truncated, true);
  await assert.rejects(run("search_students", ADMIN1, I1, "institution_admin", { query: "x" }), (e: any) => e.status === 400); // too short
  await assert.rejects(run("search_students", ADMIN1, I1, "institution_admin", { query: "ab'; drop table profiles; --" , institution_id: I2 }), (e: any) => e.status === 400); // unknown key
  // a hostile string is just text
  assert.deepEqual(((await run("search_students", ADMIN1, I1, "institution_admin", { query: "ab'; drop table public.profiles; --" })) as any).students, []);
  assert.equal(((await run("get_institution_overview", ADMIN1, I1, "institution_admin")) as any).students, 6);
});

// ---------------------------------------------------------------- students: profile (IDOR)
t("get_student_profile: admin sees contact + placement; teacher sees placement without contact; unknown/foreign ids are identical 404s", async () => {
  const a: any = await run("get_student_profile", ADMIN1, I1, "institution_admin", { student_id: S1 });
  assert.equal(a.student.email, "student1@x.dz");
  assert.deepEqual(a.classes.map((c: any) => c.name), ["Class 1"]);
  assert.deepEqual(a.groups.map((g: any) => [g.name, g.level]), [["G1", "L1"]]);
  const t1: any = await run("get_student_profile", TA, I1, "teacher", { student_id: S1 });
  assert.equal(t1.student.email, undefined);
  assert.equal(t1.student.phone, undefined);
  assert.equal(t1.student.first_name, "Amine");
  await assert.rejects(run("get_student_profile", TA, I1, "teacher", { student_id: S3 }), notFound, "teacher A cannot read teacher B's student");
  await assert.rejects(run("get_student_profile", ADMIN1, I1, "institution_admin", { student_id: S2 }), notFound, "other institution");
  await assert.rejects(run("get_student_profile", ADMIN1, I1, "institution_admin", { student_id: GHOST }), notFound, "nonexistent");
  await assert.rejects(run("get_student_profile", ADMIN1, I1, "institution_admin", { student_id: TA }), notFound, "a teacher id is not a student");
  await assert.rejects(run("get_student_profile", ADMIN2, I2, "institution_admin", { student_id: S1 }), notFound, "admin 2 -> student of inst 1");
  // identity claims a different institution than the DB truth => still nothing
  await assert.rejects(run("get_student_profile", ADMIN1, I2, "institution_admin", { student_id: S1 }), notFound, "forged institution in identity");
  // the student: self only
  const me: any = await run("get_student_profile", S1, I1, "student");
  assert.equal(me.student.id, S1);
  assert.equal(me.student.email, "student1@x.dz");
  assert.equal(((await run("get_student_profile", S1, I1, "student", { student_id: S1 })) as any).student.id, S1);
  await assert.rejects(run("get_student_profile", S1, I1, "student", { student_id: S4 }), notFound, "classmate");
  await assert.rejects(run("get_student_profile", S1, I1, "student", { student_id: S2 }), notFound);
  // admin must name the student; a student id for the other role path does not exist
  await assert.rejects(run("get_student_profile", ADMIN1, I1, "institution_admin"), (e: any) => e.status === 400);
});
t("get_student_profile: missing placement is reported as data gaps, not invented", async () => {
  const r: any = await run("get_student_profile", ADMIN1, I1, "institution_admin", { student_id: S5 });
  assert.deepEqual(r.classes, []);
  assert.deepEqual(r.groups, []);
  assert.deepEqual(r.data_gaps, ["no_class_enrollment", "no_group_membership"]);
});

// ---------------------------------------------------------------- students: results
t("get_student_results: admin sees all with correct percentages and no teacher note; teacher only own assessments", async () => {
  const a: any = await run("get_student_results", ADMIN1, I1, "institution_admin", { student_id: S1 });
  assert.equal(a.count, 3);
  const byTitle = Object.fromEntries(a.results.map((r: any) => [r.title, r]));
  assert.equal(byTitle["Math exam"].pct, 75);
  assert.equal(byTitle["Math quiz (unpublished)"].pct, 80);
  assert.equal(byTitle["Math quiz (unpublished)"].results_published, false);
  assert.equal(byTitle["Physics for G1 by TB"].pct, 50);
  assert.ok(!JSON.stringify(a).includes("teacher private note"), "teacher notes are never selected");
  const ta: any = await run("get_student_results", TA, I1, "teacher", { student_id: S1 });
  assert.deepEqual(ta.results.map((r: any) => r.title).sort(), ["Math exam", "Math quiz (unpublished)"], "TA does not see TB's assessment");
  const tb: any = await run("get_student_results", TB, I1, "teacher", { student_id: S3 });
  assert.deepEqual(tb.results.map((r: any) => r.title), ["Physics exam"]);
  await assert.rejects(run("get_student_results", TB, I1, "teacher", { student_id: S1 }), notFound, "S1 is not in TB's groups");
  await assert.rejects(run("get_student_results", S1, I1, "student", { student_id: S1 }), (e: any) => e.status === 403, "students use get_my_results");
  const dated: any = await run("get_student_results", ADMIN1, I1, "institution_admin", { student_id: S1, from: new Date(Date.now() - 2 * 86400000).toISOString().slice(0, 10) });
  assert.deepEqual(dated.results.map((r: any) => r.title), ["Math exam"], "period filter");
  await assert.rejects(run("get_student_results", ADMIN1, I1, "institution_admin", { student_id: S1, from: "2026-12-10", to: "2026-01-01" }), (e: any) => e.code === "invalid_period");
  const empty: any = await run("get_student_results", ADMIN1, I1, "institution_admin", { student_id: S5 });
  assert.deepEqual([empty.count, empty.results], [0, []]);
});

// ---------------------------------------------------------------- students: attendance
t("get_student_attendance: counts, rate, reasons only for admin, teacher limited to groups they teach, student self only", async () => {
  const a: any = await run("get_student_attendance", ADMIN1, I1, "institution_admin", { student_id: S1 });
  const st = Object.fromEntries(a.by_status.map((x: any) => [x.status, x.records]));
  assert.deepEqual(st, { absent: 3, late: 1, present: 2 });
  assert.equal(a.total_records, 6);
  assert.equal(a.absent_records, 3);
  assert.equal(a.absence_rate_pct, 50);
  assert.ok(a.recent_non_present.some((r: any) => r.reason === "medical note"), "admin sees reasons");
  const ta: any = await run("get_student_attendance", TA, I1, "teacher", { student_id: S1 });
  assert.equal(ta.total_records, 5, "TB's record (group G2) is excluded for TA");
  assert.ok(!JSON.stringify(ta).includes("medical note") && !JSON.stringify(ta).includes("other teacher record"), "no reasons for teachers");
  assert.ok(ta.recent_non_present.every((r: any) => !("reason" in r)));
  const me: any = await run("get_student_attendance", S1, I1, "student");
  assert.equal(me.total_records, 6, "a student sees their own full record");
  assert.ok(!("reason" in me.recent_non_present[0]));
  await assert.rejects(run("get_student_attendance", S1, I1, "student", { student_id: S4 }), notFound);
  await assert.rejects(run("get_student_attendance", TA, I1, "teacher", { student_id: S3 }), notFound);
  const none: any = await run("get_student_attendance", ADMIN1, I1, "institution_admin", { student_id: S5 });
  assert.deepEqual([none.total_records, none.absence_rate_pct, none.by_status], [0, null, []], "no records => null rate, not 0%");
});

// ---------------------------------------------------------------- students: academic summary
t("get_student_academic_summary: correct statistics per role; gaps reported", async () => {
  const a: any = await run("get_student_academic_summary", ADMIN1, I1, "institution_admin", { student_id: S1 });
  assert.equal(a.results.count, 3);
  assert.equal(a.results.overall_avg_pct, 68.3); // (75 + 80 + 50) / 3
  assert.deepEqual(a.results.by_module.map((m: any) => [m.module, m.count, m.avg_pct]), [["Math", 2, 77.5], ["Physics", 1, 50]]);
  assert.equal(a.attendance.total_records, 6);
  assert.equal(a.attendance.absence_rate_pct, 50);
  assert.deepEqual(a.data_gaps, []);
  assert.deepEqual(a.classes.map((c: any) => c.name), ["Class 1"]);
  // the student sees only PUBLISHED results (the unpublished quiz is excluded)
  const me: any = await run("get_student_academic_summary", S1, I1, "student");
  assert.equal(me.results.count, 2);
  assert.equal(me.results.overall_avg_pct, 62.5); // (75 + 50) / 2
  assert.ok(!JSON.stringify(me).includes("unpublished"));
  // teacher A: only own assessments
  const ta: any = await run("get_student_academic_summary", TA, I1, "teacher", { student_id: S1 });
  assert.equal(ta.results.count, 2);
  assert.equal(ta.results.overall_avg_pct, 77.5);
  // missing data
  const gap: any = await run("get_student_academic_summary", ADMIN1, I1, "institution_admin", { student_id: S5 });
  assert.deepEqual(gap.data_gaps, ["no_class_enrollment", "no_group_membership", "no_visible_results", "no_attendance_records_in_period"]);
  assert.equal(gap.results.overall_avg_pct, null);
  await assert.rejects(run("get_student_academic_summary", TA, I1, "teacher", { student_id: S3 }), notFound);
  await assert.rejects(run("get_student_academic_summary", ADMIN2, I2, "institution_admin", { student_id: S1 }), notFound);
});

// ---------------------------------------------------------------- teachers
t("search_teachers / get_teacher_profile: admin only searches; contact only for admin or self; no cross-institution", async () => {
  const r: any = await run("search_teachers", ADMIN1, I1, "institution_admin", { query: "amrani" });
  assert.deepEqual(r.teachers.map((x: any) => x.teacher_id), [TA]);
  assert.deepEqual(((await run("search_teachers", ADMIN2, I2, "institution_admin", { query: "amrani" })) as any).teachers, []);
  await assert.rejects(run("search_teachers", TA, I1, "teacher", { query: "amrani" }), (e: any) => e.status === 403);
  await assert.rejects(run("search_teachers", S1, I1, "student", { query: "amrani" }), (e: any) => e.status === 403);
  const adm: any = await run("get_teacher_profile", ADMIN1, I1, "institution_admin", { teacher_id: TA });
  assert.equal(adm.teacher.email, "teachera@x.dz");
  const self: any = await run("get_teacher_profile", TA, I1, "teacher");
  assert.equal(self.teacher.id, TA);
  assert.equal(self.teacher.email, "teachera@x.dz");
  await assert.rejects(run("get_teacher_profile", TA, I1, "teacher", { teacher_id: TB }), notFound, "teacher cannot read a colleague");
  await assert.rejects(run("get_teacher_profile", S1, I1, "student"), (e: any) => e.status === 403);
  await assert.rejects(run("get_teacher_profile", ADMIN1, I1, "institution_admin", { teacher_id: T2 }), notFound, "other institution");
  await assert.rejects(run("get_teacher_profile", ADMIN1, I1, "institution_admin", { teacher_id: S1 }), notFound, "a student id is not a teacher");
  await assert.rejects(run("get_teacher_profile", ADMIN1, I1, "institution_admin", { teacher_id: GHOST }), notFound);
});
t("get_teacher_assignments / get_teacher_workload: correct numbers, own scope for teachers, empty teacher reported as a gap", async () => {
  const a: any = await run("get_teacher_assignments", ADMIN1, I1, "institution_admin", { teacher_id: TA });
  assert.deepEqual(a.modules.map((m: any) => [m.name, m.level, m.hours]), [["Math", "L1", 40]]);
  assert.deepEqual(a.subjects.map((s: any) => [s.name, s.class_name]), [["Maths S", "Class 1"]]);
  assert.deepEqual(a.groups.map((g: any) => [g.name, g.level, g.class_name, g.members]), [["G1", "L1", "Class 1", 3]]); // S1, S4, S6
  const w: any = await run("get_teacher_workload", ADMIN1, I1, "institution_admin", { teacher_id: TA });
  assert.deepEqual([w.modules, w.subjects, w.groups, w.students, w.weekly_sessions, w.classes_in_timetable, w.module_hours_total], [1, 1, 1, 3, 1, 1, 40]);
  assert.deepEqual(w.assessments, { total: 2, results_pending_publication: 1, upcoming: 1 }); // A1 (held today, published) + A4 quiz unpublished results
  const self: any = await run("get_teacher_workload", TA, I1, "teacher");
  assert.equal(self.groups, 1);
  const tb: any = await run("get_teacher_assignments", TB, I1, "teacher");
  assert.deepEqual(tb.groups.map((g: any) => g.name), ["G2"]);
  await assert.rejects(run("get_teacher_assignments", TA, I1, "teacher", { teacher_id: TB }), notFound);
  await assert.rejects(run("get_teacher_workload", S1, I1, "student"), (e: any) => e.status === 403);
  await assert.rejects(run("get_teacher_workload", ADMIN2, I2, "institution_admin", { teacher_id: TA }), notFound);
});
t("get_schedule with teacher_id: admin any teacher of the institution, teacher self only, students never", async () => {
  const labelsOf = (r: any) => r.entries.map((e: any) => e.label);
  assert.deepEqual(labelsOf(await run("get_schedule", ADMIN1, I1, "institution_admin", { teacher_id: TB })), ["S-C1B-TB"]);
  assert.deepEqual(labelsOf(await run("get_schedule", TA, I1, "teacher", { teacher_id: TA })), ["S-C1-TA"]);
  assert.deepEqual(labelsOf(await run("get_schedule", TA, I1, "teacher")), ["S-C1-TA"], "existing behaviour unchanged");
  await assert.rejects(run("get_schedule", TA, I1, "teacher", { teacher_id: TB }), notFound);
  await assert.rejects(run("get_schedule", ADMIN1, I1, "institution_admin", { teacher_id: T2 }), notFound);
  await assert.rejects(run("get_schedule", S1, I1, "student", { teacher_id: TA }), (e: any) => e.code === "out_of_scope");
});

// ---------------------------------------------------------------- cross-cutting
t("role matrix at the gateway: every tool is refused to roles that do not hold it, whatever the arguments", async () => {
  const deny = (tool: any, who: string, role: AiRole, input: unknown) => assert.rejects(run(tool, who, I1, role, input), (e: any) => e.status === 403, `${role} -> ${tool}`);
  await deny("search_teachers", S1, "student", { query: "ab" });
  await deny("get_student_results", S1, "student", { student_id: S1 });
  await deny("get_teacher_profile", S1, "student", {});
  await deny("search_students", S1, "student", { query: "ab" });
  await deny("get_institution_overview", TA, "teacher", {});
  await deny("search_teachers", TA, "teacher", { query: "ab" });
});
const TABLES = ["profiles", "user_roles", "results", "attendance_records", "group_memberships", "enrollments", "assessments", "modules", "subjects", "schedules", "classes", "groups", "institutions"];
const snapshot = () => psql(DB, `select md5(${TABLES.map((n) => `coalesce((select string_agg(x::text, '' order by x::text) from public.${n} x), '')`).join(" || ")})`).trim();
let SNAP = "";
before(() => { if (enabled) SNAP = snapshot(); });
t("no write happened: a content hash of every touched table is identical before and after all the tool calls above", async () => {
  assert.ok(SNAP.length === 32);
  assert.equal(snapshot(), SNAP);
});
