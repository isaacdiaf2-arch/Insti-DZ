/**
 * Read-only gateway tools about people: students and teachers.
 *
 * Schema facts this file relies on (verified in migrations 0002/0003/0004/0007/0009/0011):
 *  - students: profiles + user_roles(role='student'); class via enrollments(student_id,class_id);
 *    groups via group_memberships(student_id,group_id); level via groups.level_id -> academic_levels.name.
 *  - teachers: profiles + user_roles(role='teacher'); NO groups.teacher_id exists. A teacher teaches a group when a
 *    non-archived module with modules.teacher_id = teacher shares the group's level_id (public.teaches_group()).
 *    Other teacher links: subjects.teacher_id, schedules.teacher_id, assessments.teacher_id.
 *  - profiles.sdz_app_user may SELECT only id,email,first_name,last_name,phone,avatar_url,institution_id,totp_enabled,created_at.
 *  - RLS lets EVERY user of an institution read all its profiles, enrollments, modules, groups and the timetable, and
 *    user_roles is readable only by managers or for oneself. So visibility is narrowed explicitly here, per role.
 * Rules: identity comes from the verified identity, never from input; every query binds institution_id; a target the
 * caller may not see is indistinguishable from a missing one (404 not_found, so ids cannot be enumerated);
 * only these tools' SQL runs, the model never supplies SQL; secrets / teacher notes are never selected.
 */
import { z } from "zod";
import { AiHttpError, type AiIdentity } from "./ai-token.server.ts";

export type Exec = (text: string, values: unknown[]) => Promise<Record<string, unknown>[]>;

const uuid = z.string().uuid();
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((s) => !Number.isNaN(Date.parse(s)), "invalid date");
export const MAX_RANGE_DAYS = 366;

export const peopleSchemas = {
  search_students: z.object({ query: z.string().trim().min(2).max(60), limit: z.number().int().min(1).max(20).optional() }).strict(),
  get_student_profile: z.object({ student_id: uuid.optional() }).strict(),
  get_student_results: z.object({ student_id: uuid, from: date.optional(), to: date.optional() }).strict(),
  get_student_attendance: z.object({ student_id: uuid.optional(), from: date.optional(), to: date.optional() }).strict(),
  get_student_academic_summary: z.object({ student_id: uuid.optional() }).strict(),
  search_teachers: z.object({ query: z.string().trim().min(2).max(60), limit: z.number().int().min(1).max(20).optional() }).strict(),
  get_teacher_profile: z.object({ teacher_id: uuid.optional() }).strict(),
  get_teacher_assignments: z.object({ teacher_id: uuid.optional() }).strict(),
  get_teacher_workload: z.object({ teacher_id: uuid.optional() }).strict(),
} as const;
export const PEOPLE_TOOLS = Object.keys(peopleSchemas) as (keyof typeof peopleSchemas)[];

/** Same spelling list as the service's analytics (a test asserts they stay identical). */
export const ABSENT_STATUS = /^(absent|absente|absence|abs|غائب|غياب|غايب)$/i;

const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));
const round1 = (x: number) => Math.round(x * 10) / 10;
const notFound = () => new AiHttpError(404, "not_found");
const likePattern = (q: string) => `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

export function period(input: { from?: string; to?: string }) {
  const to = input.to ?? new Date().toISOString().slice(0, 10);
  const from = input.from ?? new Date(Date.parse(to) - 29 * 86_400_000).toISOString().slice(0, 10);
  if (Date.parse(from) > Date.parse(to) || (Date.parse(to) - Date.parse(from)) / 86_400_000 > MAX_RANGE_DAYS) throw new AiHttpError(400, "invalid_period");
  return { from, to };
}

type Person = { id: string; first_name: string; last_name: string; email: string | null; phone: string | null };

// ---- target resolution (the single IDOR choke point) -------------------------------------------------------------

/** Who may a caller see as a student? admin: any student of the institution; teacher: members of groups they teach; student: self. */
export async function resolveStudent(id: AiIdentity, exec: Exec, requested: string | undefined): Promise<Person> {
  let target = requested;
  if (id.role === "student") {
    if (requested !== undefined && requested !== id.userId) throw notFound();
    target = id.userId;
  }
  if (!target) throw new AiHttpError(400, "invalid_arguments");
  const scope: Record<AiIdentity["role"], string> = {
    institution_admin: "exists (select 1 from public.user_roles r where r.user_id = p.id and r.role = 'student' and r.institution_id = $1::uuid)",
    teacher: "exists (select 1 from public.group_memberships gm where gm.student_id = p.id and gm.institution_id = $1::uuid and public.teaches_group(gm.group_id))",
    student: "p.id = $3::uuid",
  };
  const rows = await exec(
    `select p.id, p.first_name, p.last_name, p.email, p.phone
       from public.profiles p
      where p.id = $2::uuid and p.institution_id = $1::uuid and ${scope[id.role]}`,
    [id.institutionId, target, id.userId],
  );
  if (rows.length !== 1) throw notFound();
  return rows[0] as unknown as Person;
}

/** Who may a caller see as a teacher? admin: any teacher of the institution; teacher: self only; student: nobody. */
export async function resolveTeacher(id: AiIdentity, exec: Exec, requested: string | undefined): Promise<Person> {
  if (id.role === "student") throw new AiHttpError(403, "tool_not_allowed_for_role");
  let target = requested;
  if (id.role === "teacher") {
    if (requested !== undefined && requested !== id.userId) throw notFound();
    target = id.userId;
  }
  if (!target) throw new AiHttpError(400, "invalid_arguments");
  const rows = await exec(
    `select p.id, p.first_name, p.last_name, p.email, p.phone
       from public.profiles p
      where p.id = $2::uuid and p.institution_id = $1::uuid
        and exists (select 1 from public.user_roles r where r.user_id = p.id and r.role = 'teacher' and r.institution_id = $1::uuid)`,
    [id.institutionId, target],
  );
  if (rows.length !== 1) throw notFound();
  return rows[0] as unknown as Person;
}

/** Contact data (email/phone) only for an administrator of the institution or the person themself. */
const contactVisible = (id: AiIdentity, p: Person) => id.role === "institution_admin" || id.userId === p.id;
const nameOf = (p: Person) => ({ id: p.id, first_name: p.first_name, last_name: p.last_name });

async function studentPlacement(id: AiIdentity, exec: Exec, studentId: string) {
  const classes = await exec(
    `select c.id as class_id, c.name, c.specialty, c.stage, c.stream
       from public.enrollments e join public.classes c on c.id = e.class_id and c.institution_id = e.institution_id
      where e.student_id = $2::uuid and e.institution_id = $1::uuid order by c.name`,
    [id.institutionId, studentId],
  );
  const groups = await exec(
    `select g.id as group_id, g.name, l.name as level
       from public.group_memberships gm join public.groups g on g.id = gm.group_id and g.institution_id = gm.institution_id
       left join public.academic_levels l on l.id = g.level_id and l.institution_id = g.institution_id
      where gm.student_id = $2::uuid and gm.institution_id = $1::uuid and g.archived = false order by g.name`,
    [id.institutionId, studentId],
  );
  return { classes, groups };
}

type ResultRow = { assessment_id: string; title: string; kind: string; held_on: string | null; max_score: number | null; weight: number | null; score: number | null; module: string | null; results_published: boolean };

async function studentResults(id: AiIdentity, exec: Exec, studentId: string, from: string | null, to: string | null, limit = 100): Promise<ResultRow[]> {
  // student: only published results (what the student can see); teacher: only assessments they own/teach; admin: all.
  const scope: Record<AiIdentity["role"], string> = {
    institution_admin: "true",
    teacher: "(a.teacher_id = $3::uuid or public.teaches_module(a.module_id))",
    student: "(a.published and a.results_published)",
  };
  const rows = await exec(
    `select a.id as assessment_id, a.title, a.kind, a.held_on, a.max_score, a.weight, r.score, m.name as module, a.results_published
       from public.results r
       join public.assessments a on a.id = r.assessment_id and a.institution_id = r.institution_id
       left join public.modules m on m.id = a.module_id and m.institution_id = a.institution_id
      where r.institution_id = $1::uuid and r.student_id = $2::uuid and a.institution_id = $1::uuid and ${scope[id.role]}
        and ($4::date is null or a.held_on >= $4::date) and ($5::date is null or a.held_on <= $5::date)
      order by a.held_on desc nulls last, a.created_at desc limit ${limit}`,
    [id.institutionId, studentId, id.userId, from, to],
  );
  return rows.map((r) => ({ ...r, max_score: num(r.max_score), weight: num(r.weight), score: num(r.score) })) as unknown as ResultRow[];
}

const pct = (r: ResultRow) => (r.score !== null && r.max_score !== null && r.max_score > 0 ? round1((r.score / r.max_score) * 100) : null);

async function studentAttendance(id: AiIdentity, exec: Exec, studentId: string, p: { from: string; to: string }) {
  // RLS already limits a teacher to records of groups they teach; the same condition is repeated explicitly.
  const teacherOnly = id.role === "teacher" ? "and public.teaches_group(ar.group_id)" : "";
  const byStatus = await exec(
    `select ar.status, count(*)::int as records, coalesce(sum(ar.minutes_late), 0)::numeric as minutes_late_total
       from public.attendance_records ar
      where ar.institution_id = $1::uuid and ar.student_id = $2::uuid and ar.session_date between $3::date and $4::date ${teacherOnly}
      group by ar.status order by ar.status`,
    [id.institutionId, studentId, p.from, p.to],
  );
  const total = byStatus.reduce((s, r) => s + Number(r.records ?? 0), 0);
  const absent = byStatus.filter((r) => ABSENT_STATUS.test(String(r.status).trim())).reduce((s, r) => s + Number(r.records ?? 0), 0);
  return {
    period: p,
    by_status: byStatus.map((r) => ({ status: r.status, records: num(r.records), minutes_late_total: num(r.minutes_late_total) })),
    total_records: total,
    absent_records: absent,
    absence_rate_pct: total > 0 ? round1((absent / total) * 100) : null,
  };
}

const mean = (xs: number[]) => (xs.length ? round1(xs.reduce((s, x) => s + x, 0) / xs.length) : null);

export const peopleRunners = {
  async search_students(id: AiIdentity, input: Record<string, any>, exec: Exec) {
    if (id.role === "student") throw new AiHttpError(403, "tool_not_allowed_for_role");
    const limit = input.limit ?? 10;
    const scope = id.role === "teacher" ? "and exists (select 1 from public.group_memberships gm where gm.student_id = p.id and gm.institution_id = $1::uuid and public.teaches_group(gm.group_id))" : "and exists (select 1 from public.user_roles r where r.user_id = p.id and r.role = 'student' and r.institution_id = $1::uuid)";
    const rows = await exec(
      `select p.id as student_id, p.first_name, p.last_name,
              (select coalesce(jsonb_agg(c.name order by c.name), '[]'::jsonb) from public.enrollments e join public.classes c on c.id = e.class_id where e.student_id = p.id and e.institution_id = $1::uuid) as classes
         from public.profiles p
        where p.institution_id = $1::uuid ${scope}
          and ((p.first_name || ' ' || p.last_name) ilike $2 escape '\\' or (p.last_name || ' ' || p.first_name) ilike $2 escape '\\')
        order by p.last_name, p.first_name limit ${limit + 1}`,
      [id.institutionId, likePattern(input.query)],
    );
    return { students: rows.slice(0, limit), truncated: rows.length > limit, note: rows.length === 0 ? "no_match" : undefined };
  },

  async get_student_profile(id: AiIdentity, input: Record<string, any>, exec: Exec) {
    const s = await resolveStudent(id, exec, input.student_id);
    const placement = await studentPlacement(id, exec, s.id);
    const contact = contactVisible(id, s) ? { email: s.email, phone: s.phone } : {};
    return { student: { ...nameOf(s), ...contact }, ...placement, data_gaps: [...(placement.classes.length === 0 ? ["no_class_enrollment"] : []), ...(placement.groups.length === 0 ? ["no_group_membership"] : [])] };
  },

  async get_student_results(id: AiIdentity, input: Record<string, any>, exec: Exec) {
    if (id.role === "student") throw new AiHttpError(403, "tool_not_allowed_for_role"); // students use get_my_results
    const s = await resolveStudent(id, exec, input.student_id);
    const p = period({ from: input.from, to: input.to });
    const rows = await studentResults(id, exec, s.id, input.from ?? null, input.to ?? null);
    return { student: nameOf(s), results: rows.map((r) => ({ ...r, pct: pct(r) })), count: rows.length, filtered_by_period: !!(input.from || input.to) ? p : null };
  },

  async get_student_attendance(id: AiIdentity, input: Record<string, any>, exec: Exec) {
    const s = await resolveStudent(id, exec, input.student_id);
    const p = period({ from: input.from, to: input.to });
    const summary = await studentAttendance(id, exec, s.id, p);
    // free-text reason only for administrators (it can contain health or family details)
    const reason = id.role === "institution_admin" ? ", ar.reason" : "";
    const teacherOnly = id.role === "teacher" ? "and public.teaches_group(ar.group_id)" : "";
    const recent = await exec(
      `select ar.session_date, ar.period_index, ar.status, ar.minutes_late${reason}
         from public.attendance_records ar
        where ar.institution_id = $1::uuid and ar.student_id = $2::uuid and ar.session_date between $3::date and $4::date ${teacherOnly}
          and lower(btrim(ar.status)) <> 'present'
        order by ar.session_date desc, ar.period_index desc limit 30`,
      [id.institutionId, s.id, p.from, p.to],
    );
    return { student: nameOf(s), ...summary, recent_non_present: recent.map((r) => ({ ...r, minutes_late: num(r.minutes_late) })) };
  },

  async get_student_academic_summary(id: AiIdentity, input: Record<string, any>, exec: Exec) {
    const s = await resolveStudent(id, exec, input.student_id);
    const placement = await studentPlacement(id, exec, s.id);
    const rows = await studentResults(id, exec, s.id, null, null, 200);
    const scored = rows.map((r) => ({ r, p: pct(r) })).filter((x): x is { r: ResultRow; p: number } => x.p !== null);
    const byModule = new Map<string, number[]>();
    for (const { r, p } of scored) byModule.set(r.module ?? "—", [...(byModule.get(r.module ?? "—") ?? []), p]);
    const att = await studentAttendance(id, exec, s.id, period({}));
    const gaps: string[] = [];
    if (placement.classes.length === 0) gaps.push("no_class_enrollment");
    if (placement.groups.length === 0) gaps.push("no_group_membership");
    if (scored.length === 0) gaps.push("no_visible_results");
    if (att.total_records === 0) gaps.push("no_attendance_records_in_period");
    return {
      student: nameOf(s),
      classes: placement.classes,
      groups: placement.groups,
      results: {
        count: scored.length,
        overall_avg_pct: mean(scored.map((x) => x.p)),
        overall_avg_note: "unweighted mean of per-assessment percentages",
        by_module: [...byModule.entries()].map(([module, ps]) => ({ module, count: ps.length, avg_pct: mean(ps) })).sort((a, b) => a.module.localeCompare(b.module)),
        latest: scored.slice(0, 5).map(({ r, p }) => ({ title: r.title, held_on: r.held_on, pct: p })),
      },
      attendance: { period: att.period, total_records: att.total_records, absent_records: att.absent_records, absence_rate_pct: att.absence_rate_pct },
      data_gaps: gaps,
      as_of: new Date().toISOString(),
    };
  },

  async search_teachers(id: AiIdentity, input: Record<string, any>, exec: Exec) {
    if (id.role !== "institution_admin") throw new AiHttpError(403, "tool_not_allowed_for_role");
    const limit = input.limit ?? 10;
    const rows = await exec(
      `select p.id as teacher_id, p.first_name, p.last_name
         from public.profiles p
        where p.institution_id = $1::uuid
          and exists (select 1 from public.user_roles r where r.user_id = p.id and r.role = 'teacher' and r.institution_id = $1::uuid)
          and ((p.first_name || ' ' || p.last_name) ilike $2 escape '\\' or (p.last_name || ' ' || p.first_name) ilike $2 escape '\\')
        order by p.last_name, p.first_name limit ${limit + 1}`,
      [id.institutionId, likePattern(input.query)],
    );
    return { teachers: rows.slice(0, limit), truncated: rows.length > limit, note: rows.length === 0 ? "no_match" : undefined };
  },

  async get_teacher_profile(id: AiIdentity, input: Record<string, any>, exec: Exec) {
    const t = await resolveTeacher(id, exec, input.teacher_id);
    const contact = contactVisible(id, t) ? { email: t.email, phone: t.phone } : {};
    return { teacher: { ...nameOf(t), ...contact } };
  },

  async get_teacher_assignments(id: AiIdentity, input: Record<string, any>, exec: Exec) {
    const t = await resolveTeacher(id, exec, input.teacher_id);
    const a = await assignments(id, exec, t.id);
    return { teacher: nameOf(t), ...a, data_gaps: a.modules.length + a.subjects.length === 0 ? ["no_modules_or_subjects_assigned"] : [] };
  },

  async get_teacher_workload(id: AiIdentity, input: Record<string, any>, exec: Exec) {
    const t = await resolveTeacher(id, exec, input.teacher_id);
    const a = await assignments(id, exec, t.id);
    const sched = await exec(
      `select count(*)::int as weekly_sessions, count(distinct s.class_id)::int as classes
         from public.schedules s where s.institution_id = $1::uuid and s.teacher_id = $2::uuid and s.archived = false`,
      [id.institutionId, t.id],
    );
    const students = await exec(
      `select count(distinct gm.student_id)::int as n
         from public.group_memberships gm join public.groups g on g.id = gm.group_id and g.institution_id = gm.institution_id
        where gm.institution_id = $1::uuid and g.archived = false
          and exists (select 1 from public.modules m where m.institution_id = $1::uuid and m.teacher_id = $2::uuid and m.archived = false and m.level_id = g.level_id)`,
      [id.institutionId, t.id],
    );
    const ass = await exec(
      `select count(*)::int as total,
              (count(*) filter (where published and not results_published))::int as results_pending_publication,
              (count(*) filter (where held_on >= current_date))::int as upcoming
         from public.assessments where institution_id = $1::uuid and teacher_id = $2::uuid`,
      [id.institutionId, t.id],
    );
    const hours = a.modules.map((m) => num(m.hours)).filter((h): h is number => h !== null);
    return {
      teacher: nameOf(t),
      modules: a.modules.length,
      subjects: a.subjects.length,
      groups: a.groups.length,
      students: num(students[0]?.n) ?? 0,
      weekly_sessions: num(sched[0]?.weekly_sessions) ?? 0,
      classes_in_timetable: num(sched[0]?.classes) ?? 0,
      module_hours_total: hours.length ? round1(hours.reduce((s, h) => s + h, 0)) : null,
      assessments: { total: num(ass[0]?.total) ?? 0, results_pending_publication: num(ass[0]?.results_pending_publication) ?? 0, upcoming: num(ass[0]?.upcoming) ?? 0 },
      as_of: new Date().toISOString(),
    };
  },
};

async function assignments(id: AiIdentity, exec: Exec, teacherId: string) {
  const modules = await exec(
    `select m.id as module_id, m.name, m.code, m.hours, m.coefficient, l.name as level
       from public.modules m left join public.academic_levels l on l.id = m.level_id and l.institution_id = m.institution_id
      where m.institution_id = $1::uuid and m.teacher_id = $2::uuid and m.archived = false order by m.name`,
    [id.institutionId, teacherId],
  );
  const subjects = await exec(
    `select s.id as subject_id, s.name, c.name as class_name
       from public.subjects s left join public.classes c on c.id = s.class_id and c.institution_id = s.institution_id
      where s.institution_id = $1::uuid and s.teacher_id = $2::uuid order by s.name`,
    [id.institutionId, teacherId],
  );
  // The platform's own definition of "teaches a group" (public.teaches_group): same level as one of the teacher's modules.
  const groups = await exec(
    `select g.id as group_id, g.name, l.name as level, c.name as class_name,
            (select count(*)::int from public.group_memberships gm where gm.group_id = g.id and gm.institution_id = $1::uuid) as members
       from public.groups g
       left join public.academic_levels l on l.id = g.level_id and l.institution_id = g.institution_id
       left join public.classes c on c.id = g.class_id and c.institution_id = g.institution_id
      where g.institution_id = $1::uuid and g.archived = false
        and exists (select 1 from public.modules m where m.institution_id = $1::uuid and m.teacher_id = $2::uuid and m.archived = false and m.level_id = g.level_id)
      order by g.name`,
    [id.institutionId, teacherId],
  );
  return {
    modules: modules.map((m) => ({ ...m, hours: num(m.hours), coefficient: num(m.coefficient) })),
    subjects,
    groups,
  };
}
