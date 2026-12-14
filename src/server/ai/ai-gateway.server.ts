/**
 * Read gateway tools. Every query runs through `exec`, which the wiring binds to a transaction opened
 * by `withRlsDbClient(userId)`, so the platform's existing RLS applies. Identity (user, institution, role)
 * ALWAYS comes from the database-verified identity, never from tool input: inputs are strict (unknown keys rejected).
 */
import { z } from "zod";
import { AiHttpError, GATEWAY_TOOLS, ROLE_TOOLS, type AiIdentity, type AiRole, type GatewayTool } from "./ai-token.server.ts";
import { peopleRunners, peopleSchemas, resolveTeacher } from "./ai-gateway-people.server.ts";

export type { Exec } from "./ai-gateway-people.server.ts";
import type { Exec } from "./ai-gateway-people.server.ts";

const uuid = z.string().uuid();
const date = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((s) => !Number.isNaN(Date.parse(s)), "invalid date");
const MAX_RANGE_DAYS = 366;

const schemas: Record<GatewayTool, z.ZodTypeAny> = {
  get_institution_overview: z.object({}).strict(),
  get_attendance_stats: z.object({ from: date.optional(), to: date.optional(), group_id: uuid.optional(), class_id: uuid.optional() }).strict(),
  get_results_stats: z.object({ assessment_id: uuid.optional(), group_id: uuid.optional(), module_id: uuid.optional() }).strict(),
  get_my_results: z.object({ from: date.optional(), to: date.optional() }).strict(),
  get_schedule: z.object({ class_id: uuid.optional(), day_of_week: z.number().int().min(0).max(6).optional(), teacher_id: uuid.optional() }).strict(),
  ...peopleSchemas,
};

export const isGatewayTool = (n: string): n is GatewayTool => (GATEWAY_TOOLS as readonly string[]).includes(n);
export const MAX_GATEWAY_BODY_BYTES = 8 * 1024;

export function parseToolInput(tool: GatewayTool, raw: unknown): Record<string, any> {
  const r = schemas[tool].safeParse(raw ?? {});
  if (!r.success) throw new AiHttpError(400, "invalid_arguments");
  return r.data;
}

/** Fail closed if the connection role could bypass RLS: the gateway's isolation depends on RLS. */
export async function assertRlsEnforced(exec: Exec): Promise<void> {
  const rows = await exec("select (r.rolsuper or r.rolbypassrls) as bypass from pg_roles r where r.rolname = current_user", []);
  if (rows.length !== 1 || rows[0]!.bypass !== false) throw new AiHttpError(503, "rls_not_enforced");
}

const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));

function period(input: { from?: string; to?: string }) {
  const to = input.to ?? new Date().toISOString().slice(0, 10);
  const from = input.from ?? new Date(Date.parse(to) - 29 * 86_400_000).toISOString().slice(0, 10);
  if (Date.parse(from) > Date.parse(to) || (Date.parse(to) - Date.parse(from)) / 86_400_000 > MAX_RANGE_DAYS) throw new AiHttpError(400, "invalid_period");
  return { from, to };
}

async function requireTeacherScope(exec: Exec, id: AiIdentity, input: Record<string, any>) {
  if (id.role !== "teacher") return;
  if (input.group_id) {
    const r = await exec("select public.teaches_group($1::uuid) as ok", [input.group_id]);
    if (r[0]?.ok !== true) throw new AiHttpError(403, "out_of_scope");
  }
  if (input.module_id) {
    const r = await exec("select public.teaches_module($1::uuid) as ok", [input.module_id]);
    if (r[0]?.ok !== true) throw new AiHttpError(403, "out_of_scope");
  }
  if (input.assessment_id) {
    const r = await exec(
      "select exists(select 1 from public.assessments a where a.id = $1::uuid and a.institution_id = $2::uuid and (a.teacher_id = $3::uuid or public.teaches_module(a.module_id))) as ok",
      [input.assessment_id, id.institutionId, id.userId],
    );
    if (r[0]?.ok !== true) throw new AiHttpError(403, "out_of_scope");
  }
}

const runners: Record<GatewayTool, (id: AiIdentity, input: Record<string, any>, exec: Exec) => Promise<unknown>> = {
  async get_institution_overview(id, _i, exec) {
    const [r] = await exec(
      `select
         (select count(*) from public.user_roles where institution_id = $1::uuid and role = 'student')::int as students,
         (select count(*) from public.user_roles where institution_id = $1::uuid and role = 'teacher')::int as teachers,
         (select count(*) from public.classes where institution_id = $1::uuid)::int as classes,
         (select count(*) from public.groups where institution_id = $1::uuid and archived = false)::int as active_groups,
         (select count(*) from public.assessments where institution_id = $1::uuid and published)::int as published_assessments,
         (select count(*) from public.attendance_records where institution_id = $1::uuid and session_date >= current_date - 7)::int as attendance_records_last_7_days,
         (select count(*) from public.announcements where institution_id = $1::uuid and created_at >= now() - interval '30 days')::int as announcements_last_30_days`,
      [id.institutionId],
    );
    return r ?? {};
  },

  async get_attendance_stats(id, input, exec) {
    const p = period(input);
    await requireTeacherScope(exec, id, input);
    const rows = await exec(
      `select status, count(*)::int as records, coalesce(sum(minutes_late), 0)::numeric as minutes_late_total
         from public.attendance_records
        where institution_id = $1::uuid and session_date between $2::date and $3::date
          and ($4::uuid is null or group_id = $4::uuid) and ($5::uuid is null or class_id = $5::uuid)
        group by status order by status limit 20`,
      [id.institutionId, p.from, p.to, input.group_id ?? null, input.class_id ?? null],
    );
    const by_status = rows.map((r) => ({ status: r.status, records: num(r.records), minutes_late_total: num(r.minutes_late_total) }));
    return { period: p, by_status, total_records: by_status.reduce((s, r) => s + (r.records ?? 0), 0) };
  },

  async get_results_stats(id, input, exec) {
    await requireTeacherScope(exec, id, input);
    const rows = await exec(
      `select a.id as assessment_id, a.title, a.kind, a.held_on, a.max_score, a.weight,
              count(r.id)::int as results_count, round(avg(r.score)::numeric, 2) as avg_score,
              min(r.score) as min_score, max(r.score) as max_score_obtained,
              (count(*) filter (where r.score >= a.max_score * 0.5))::int as at_or_above_half
         from public.assessments a
         join public.results r on r.assessment_id = a.id and r.institution_id = a.institution_id
        where a.institution_id = $1::uuid
          and ($2::uuid is null or a.id = $2::uuid) and ($3::uuid is null or a.group_id = $3::uuid) and ($4::uuid is null or a.module_id = $4::uuid)
        group by a.id order by a.held_on desc nulls last, a.created_at desc limit 50`,
      [id.institutionId, input.assessment_id ?? null, input.group_id ?? null, input.module_id ?? null],
    );
    return { assessments: rows.map((r) => ({ ...r, max_score: num(r.max_score), weight: num(r.weight), avg_score: num(r.avg_score), min_score: num(r.min_score), max_score_obtained: num(r.max_score_obtained) })) };
  },

  async get_my_results(id, input, exec) {
    if (input.from && input.to && Date.parse(input.from) > Date.parse(input.to)) throw new AiHttpError(400, "invalid_period");
    const rows = await exec(
      `select a.title, a.kind, a.held_on, r.score, a.max_score, a.weight, m.name as module
         from public.results r
         join public.assessments a on a.id = r.assessment_id and a.institution_id = r.institution_id
         left join public.modules m on m.id = a.module_id
        where r.student_id = $2::uuid and r.institution_id = $1::uuid and a.results_published = true
          and ($3::date is null or a.held_on >= $3::date) and ($4::date is null or a.held_on <= $4::date)
        order by a.held_on desc nulls last, a.created_at desc limit 100`,
      [id.institutionId, id.userId, input.from ?? null, input.to ?? null],
    );
    return { results: rows.map((r) => ({ ...r, score: num(r.score), max_score: num(r.max_score), weight: num(r.weight) })) };
  },

  async get_schedule(id, input, exec) {
    // RLS lets everyone in an institution read its timetable, so the audience is narrowed explicitly.
    const audience: Record<AiRole, string> = {
      institution_admin: "true",
      teacher: "s.teacher_id = $2::uuid",
      student: `s.class_id in (
          select e.class_id from public.enrollments e where e.student_id = $2::uuid and e.institution_id = $1::uuid
          union
          select g.class_id from public.group_memberships gm join public.groups g on g.id = gm.group_id
           where gm.student_id = $2::uuid and gm.institution_id = $1::uuid and g.class_id is not null)`,
    };
    // Optional teacher_id (administrator: any teacher of the institution; teacher: self). No separate tool: this IS the timetable read.
    let teacherId: string | null = null;
    if (input.teacher_id !== undefined) {
      if (id.role === "student") throw new AiHttpError(403, "out_of_scope");
      teacherId = (await resolveTeacher(id, exec, input.teacher_id)).id;
    }
    const rows = await exec(
      `select s.day_of_week::int as day_of_week, s.period_index, s.start_time, s.end_time, s.label,
              c.name as class_name, sub.name as subject, rm.name as room
         from public.schedules s
         join public.classes c on c.id = s.class_id
         left join public.subjects sub on sub.id = s.subject_id
         left join public.rooms rm on rm.id = s.room_id
        where s.institution_id = $1::uuid and s.archived = false and (${audience[id.role]})
          and ($3::uuid is null or s.class_id = $3::uuid) and ($4::int is null or s.day_of_week = $4::int)
          and ($5::uuid is null or s.teacher_id = $5::uuid)
        order by s.day_of_week, s.period_index limit 200`,
      [id.institutionId, id.userId, input.class_id ?? null, input.day_of_week ?? null, teacherId],
    );
    return { entries: rows };
  },

  ...peopleRunners,
};

export async function runGatewayTool(tool: GatewayTool, identity: AiIdentity, rawInput: unknown, exec: Exec): Promise<unknown> {
  if (!ROLE_TOOLS[identity.role].includes(tool)) throw new AiHttpError(403, "tool_not_allowed_for_role");
  const input = parseToolInput(tool, rawInput);
  await assertRlsEnforced(exec);
  return runners[tool](identity, input, exec);
}
