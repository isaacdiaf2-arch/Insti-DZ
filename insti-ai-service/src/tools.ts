import { confidenceFor, daysAgo, mean, resultPoints, summarizeAttendance } from "./brain/analytics.ts";
import type { Domain } from "./brain/modes.ts";
import { HttpError, type Role, type ToolSchema } from "./types.ts";
import { parseArgs, toJsonSchema, type ArgSpec } from "./validate.ts";

export type ToolContext = { gatewayCall: (tool: string, args: Record<string, unknown>) => Promise<unknown>; role: Role; now: () => number };

export type ToolDef = {
  name: string;
  description: string;
  /** Operational domains (student, teacher, academic, attendance, administration, analytics, reporting, notification). */
  domains: readonly Domain[];
  roles: readonly Role[];
  /** Sensitive tools never run directly; they create a pending action that only its owner can approve. */
  sensitive?: boolean;
  /** Needs a registered executor (a platform write path). Hidden from the model while none is configured. */
  needsExecutor?: boolean;
  args: ArgSpec;
  /** "gateway" tools read platform data through the read gateway; "local" tools run here (drafts, analytics over gateway reads). */
  kind: "gateway" | "local";
  run?: (ctx: ToolContext, args: Record<string, unknown>) => Promise<unknown> | unknown;
  /** Human explanation shown before approval: what, why, affected data, expected result. */
  explain?: (args: Record<string, unknown>) => { operation: string; affects: string; expected: string };
};

const ALL: readonly Role[] = ["institution_admin", "teacher", "student"];
const range = { from: { type: "date", optional: true }, to: { type: "date", optional: true } } as const;
const AUDIENCES = ["all_students", "all_teachers", "class"] as const;
const notificationArgs = {
  title: { type: "string", minLen: 1, maxLen: 150 },
  body: { type: "string", minLen: 1, maxLen: 2000 },
  audience: { type: "enum", values: AUDIENCES },
  class_id: { type: "uuid", optional: true },
} as const;

const need = (cond: boolean, code = "invalid_arguments", msg?: string) => {
  if (!cond) throw new HttpError(400, code, msg);
};

export const TOOLS: readonly ToolDef[] = [
  {
    name: "get_institution_overview",
    description: "Summary of the user's institution (counts of students, teachers, groups, recent activity).",
    domains: ["administration"],
    roles: ["institution_admin"],
    kind: "gateway",
    args: {},
  },
  {
    name: "get_attendance_stats",
    description: "Attendance and absence statistics for a period. Teachers only see their own groups.",
    domains: ["attendance", "analytics"],
    roles: ["institution_admin", "teacher"],
    kind: "gateway",
    args: { ...range, group_id: { type: "uuid", optional: true }, class_id: { type: "uuid", optional: true } },
  },
  {
    name: "get_results_stats",
    description: "Statistics of assessment results (average, min, max, distribution). Teachers only see their own assessments.",
    domains: ["academic", "analytics"],
    roles: ["institution_admin", "teacher"],
    kind: "gateway",
    args: {
      assessment_id: { type: "uuid", optional: true },
      group_id: { type: "uuid", optional: true },
      module_id: { type: "uuid", optional: true },
    },
  },
  {
    name: "get_my_results",
    description: "The student's own published results.",
    domains: ["student", "academic"],
    roles: ["student"],
    kind: "gateway",
    args: { ...range },
  },
  {
    name: "get_schedule",
    description: "Timetable visible to the user.",
    domains: ["academic"],
    roles: ALL,
    kind: "gateway",
    args: { class_id: { type: "uuid", optional: true }, day_of_week: { type: "int", min: 0, max: 6, optional: true }, teacher_id: { type: "uuid", optional: true } },
  },
  // ---- students (read-only; scope enforced by the platform gateway: admin = institution, teacher = own groups, student = self) ----
  {
    name: "search_students",
    description: "Finds students by name (first/last, partial). Returns id, name and classes only. Teachers only find students of groups they teach.",
    domains: ["student"],
    roles: ["institution_admin", "teacher"],
    kind: "gateway",
    args: { query: { type: "string", minLen: 2, maxLen: 60 }, limit: { type: "int", min: 1, max: 20, optional: true } },
  },
  {
    name: "get_student_profile",
    description: "A student's profile: name, class, groups and level. Contact details only for administrators or the student. Students may only read themselves (omit student_id).",
    domains: ["student"],
    roles: ["institution_admin", "teacher", "student"],
    kind: "gateway",
    args: { student_id: { type: "uuid", optional: true } },
  },
  {
    name: "get_student_results",
    description: "A student's assessment results with percentages. Teachers only see assessments they teach. Never includes teacher notes.",
    domains: ["student", "academic"],
    roles: ["institution_admin", "teacher"],
    kind: "gateway",
    args: { student_id: { type: "uuid" }, ...range },
  },
  {
    name: "get_student_attendance",
    description: "A student's attendance for a period: counts by status, absence rate and the latest non-present records. Reasons only for administrators.",
    domains: ["student", "attendance"],
    roles: ["institution_admin", "teacher", "student"],
    kind: "gateway",
    args: { student_id: { type: "uuid", optional: true }, ...range },
  },
  {
    name: "get_student_academic_summary",
    description: "Academic summary of a student: class/groups, results per module, 30-day attendance, and explicit data gaps.",
    domains: ["student", "academic", "analytics"],
    roles: ["institution_admin", "teacher", "student"],
    kind: "gateway",
    args: { student_id: { type: "uuid", optional: true } },
  },
  // ---- teachers ----
  {
    name: "search_teachers",
    description: "Finds teachers of the institution by name. Administrators only.",
    domains: ["teacher"],
    roles: ["institution_admin"],
    kind: "gateway",
    args: { query: { type: "string", minLen: 2, maxLen: 60 }, limit: { type: "int", min: 1, max: 20, optional: true } },
  },
  {
    name: "get_teacher_profile",
    description: "A teacher's professional profile. Administrators: any teacher of the institution. Teachers: themselves only (omit teacher_id).",
    domains: ["teacher"],
    roles: ["institution_admin", "teacher"],
    kind: "gateway",
    args: { teacher_id: { type: "uuid", optional: true } },
  },
  {
    name: "get_teacher_assignments",
    description: "Modules, subjects and groups a teacher is responsible for. Administrators: any teacher; teachers: themselves.",
    domains: ["teacher", "academic"],
    roles: ["institution_admin", "teacher"],
    kind: "gateway",
    args: { teacher_id: { type: "uuid", optional: true } },
  },
  {
    name: "get_teacher_workload",
    description: "Summary of a teacher's academic duties: modules, groups, students, weekly sessions, hours and assessments awaiting result publication.",
    domains: ["teacher", "analytics"],
    roles: ["institution_admin", "teacher"],
    kind: "gateway",
    args: { teacher_id: { type: "uuid", optional: true } },
  },
  {
    name: "platform_help",
    description: "Explains what the assistant can do for the user's role and how to ask for it.",
    domains: ["general"],
    roles: ALL,
    kind: "local",
    args: { topic: { type: "string", maxLen: 200 } },
    run: (ctx, args) => ({
      topic: args.topic,
      role: ctx.role,
      assistant_can: TOOLS.filter((t) => t.roles.includes(ctx.role) && t.name !== "platform_help" && !t.needsExecutor).map((t) => ({ tool: t.name, what: t.description })),
      note: "Reads are limited to the user's own permissions. Drafts are never sent or published. Any change to data needs explicit approval.",
    }),
  },
  {
    name: "compare_attendance_periods",
    description: "Compares attendance between two periods (absence rate change in percentage points) with sample sizes and confidence.",
    domains: ["attendance", "analytics"],
    roles: ["institution_admin", "teacher"],
    kind: "local",
    args: {
      from: { type: "date" },
      to: { type: "date" },
      prev_from: { type: "date" },
      prev_to: { type: "date" },
      group_id: { type: "uuid", optional: true },
      class_id: { type: "uuid", optional: true },
    },
    run: async (ctx, a) => {
      need(String(a.from) <= String(a.to) && String(a.prev_from) <= String(a.prev_to), "invalid_arguments", "period start after end");
      const scope = { ...(a.group_id ? { group_id: a.group_id } : {}), ...(a.class_id ? { class_id: a.class_id } : {}) };
      const cur = summarizeAttendance(await ctx.gatewayCall("get_attendance_stats", { from: a.from, to: a.to, ...scope }));
      const prev = summarizeAttendance(await ctx.gatewayCall("get_attendance_stats", { from: a.prev_from, to: a.prev_to, ...scope }));
      if (!cur || !prev) return { error: "unexpected_gateway_shape" };
      const change = cur.absence_rate_pct !== null && prev.absence_rate_pct !== null ? Math.round((cur.absence_rate_pct - prev.absence_rate_pct) * 10) / 10 : null;
      return {
        current: { period: { from: a.from, to: a.to }, ...cur },
        previous: { period: { from: a.prev_from, to: a.prev_to }, ...prev },
        absence_rate_change_pts: change,
        confidence: confidenceFor(Math.min(cur.total, prev.total)),
        note: change === null ? "insufficient_data: one of the periods has no attendance records" : undefined,
        sources: [{ tool: "get_attendance_stats", periods: 2 }],
      };
    },
  },
  {
    name: "build_report",
    description: "Builds a structured report DRAFT (attendance, results or institution overview) with period, sources and limitations. Nothing is sent or saved.",
    domains: ["reporting", "analytics"],
    roles: ["institution_admin", "teacher"],
    kind: "local",
    args: { kind: { type: "enum", values: ["attendance", "results", "overview"] }, ...range },
    run: async (ctx, a) => {
      const to = String(a.to ?? daysAgo(ctx.now(), 0));
      const from = String(a.from ?? daysAgo(ctx.now(), 30));
      need(from <= to, "invalid_arguments", "period start after end");
      const generatedAt = new Date(ctx.now()).toISOString();
      const limitations: string[] = [];
      const sections: { heading: string; data: unknown }[] = [];
      const sources: { tool: string; period?: { from: string; to: string } }[] = [];
      if (a.kind === "overview") {
        if (ctx.role !== "institution_admin") throw new HttpError(403, "forbidden_report");
        sections.push({ heading: "overview", data: await ctx.gatewayCall("get_institution_overview", {}) });
        sources.push({ tool: "get_institution_overview" });
      } else if (a.kind === "attendance") {
        const s = summarizeAttendance(await ctx.gatewayCall("get_attendance_stats", { from, to }));
        if (!s) return { error: "unexpected_gateway_shape" };
        sections.push({ heading: "attendance", data: { ...s, confidence: confidenceFor(s.total) } });
        sources.push({ tool: "get_attendance_stats", period: { from, to } });
        if (s.total === 0) limitations.push("no attendance records in the period");
        if (s.total > 0 && s.total < 20) limitations.push("small sample (<20 records): low confidence");
      } else {
        const pts = resultPoints(await ctx.gatewayCall("get_results_stats", {}));
        sections.push({ heading: "results", data: { assessments: pts, overall_avg_pct: mean(pts.map((p) => p.pct)), count: pts.length } });
        sources.push({ tool: "get_results_stats" });
        if (pts.length === 0) limitations.push("no assessments with results");
        limitations.push("overall_avg_pct is the unweighted mean of per-assessment averages");
      }
      return { status: "draft", kind: a.kind, generatedAt, period: { from, to }, sections, sources, limitations };
    },
  },
  {
    name: "draft_announcement",
    description: "Prepares an announcement DRAFT. It is NOT published and nothing is sent.",
    domains: ["administration"],
    roles: ["institution_admin"],
    kind: "local",
    args: {
      title: { type: "string", minLen: 1, maxLen: 150 },
      body: { type: "string", minLen: 1, maxLen: 2000 },
      class_id: { type: "uuid", optional: true },
    },
    run: (_ctx, args) => ({ draft: { ...args, published: false }, status: "draft_not_published" }),
  },
  {
    name: "draft_notification",
    description: "Prepares a notification DRAFT for an audience. It is NOT sent.",
    domains: ["notification"],
    roles: ["institution_admin"],
    kind: "local",
    args: { ...notificationArgs },
    run: (_ctx, a) => {
      need(a.audience !== "class" || typeof a.class_id === "string", "invalid_arguments", "class_id is required when audience is class");
      return { draft: { ...a, sent: false }, status: "draft_not_sent" };
    },
  },
  {
    name: "send_notification",
    description: "Proposes SENDING a notification. Never sends by itself: it creates an approval request that the administrator must confirm.",
    domains: ["notification"],
    roles: ["institution_admin"],
    sensitive: true,
    needsExecutor: true,
    kind: "local",
    args: { ...notificationArgs, reason: { type: "string", minLen: 3, maxLen: 300 } },
    explain: (a) => ({
      operation: `إرسال إشعار «${String(a.title)}» إلى ${a.audience === "class" ? "فصل محدد" : a.audience === "all_students" ? "كل الطلاب" : "كل الأساتذة"}`,
      affects: "إشعارات المستلمين في المؤسسة (لا تعديل على الملفات)",
      expected: "تظهر الرسالة للمستلمين ولا يمكن سحبها بعد الإرسال",
    }),
  },
];

export const toolByName = (name: string): ToolDef | undefined => TOOLS.find((t) => t.name === name);

/** Effective permission = agent allows ∩ tool allows the role ∩ token scope carries it (∩ mode domains, ∩ executor available). */
export function allowedTools(agentTools: readonly string[], role: Role, scopes: readonly string[], opts: { domains?: readonly Domain[]; executors?: ReadonlySet<string> } = {}): ToolDef[] {
  return TOOLS.filter(
    (t) =>
      agentTools.includes(t.name) &&
      t.roles.includes(role) &&
      scopes.includes(`tool:${t.name}`) &&
      (!opts.domains || t.domains.some((d) => opts.domains!.includes(d))) &&
      (!t.needsExecutor || !!opts.executors?.has(t.name)),
  );
}

export const toSchema = (t: ToolDef): ToolSchema => ({ name: t.name, description: t.description, inputSchema: toJsonSchema(t.args) });
export const validateToolArgs = (t: ToolDef, input: unknown) => parseArgs(t.args, input);

/** Which of the eight operational domains have at least one live tool for a role (the UI and the report use this). */
export function domainCoverage(role: Role, executors?: ReadonlySet<string>) {
  const names = ["student", "teacher", "academic", "attendance", "administration", "analytics", "reporting", "notification"] as const;
  return Object.fromEntries(names.map((d) => [d, TOOLS.filter((t) => t.domains.includes(d) && t.roles.includes(role) && (!t.needsExecutor || executors?.has(t.name))).map((t) => t.name)]));
}
