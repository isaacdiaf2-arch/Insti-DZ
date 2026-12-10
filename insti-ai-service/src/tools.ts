import { parseArgs, toJsonSchema, type ArgSpec } from "./validate.ts";
import type { Role, ToolSchema } from "./types.ts";

export type ToolContext = { gatewayCall: (tool: string, args: Record<string, unknown>) => Promise<unknown>; role: Role };

export type ToolDef = {
  name: string;
  description: string;
  roles: readonly Role[];
  /** Sensitive tools never run directly; they need an explicit approval by their owner. None exist in v1. */
  sensitive?: boolean;
  args: ArgSpec;
  /** "gateway" tools read platform data through the read gateway; "local" tools touch no data. */
  kind: "gateway" | "local";
  run?: (ctx: ToolContext, args: Record<string, unknown>) => Promise<unknown> | unknown;
};

const ALL: readonly Role[] = ["institution_admin", "teacher", "student"];
const range = { from: { type: "date", optional: true }, to: { type: "date", optional: true } } as const;

export const TOOLS: readonly ToolDef[] = [
  {
    name: "get_institution_overview",
    description: "Summary of the user's institution (counts of students, teachers, groups, recent activity).",
    roles: ["institution_admin"],
    kind: "gateway",
    args: {},
  },
  {
    name: "get_attendance_stats",
    description: "Attendance and absence statistics for a period. Teachers only see their own groups.",
    roles: ["institution_admin", "teacher"],
    kind: "gateway",
    args: { ...range, group_id: { type: "uuid", optional: true }, class_id: { type: "uuid", optional: true } },
  },
  {
    name: "get_results_stats",
    description: "Statistics of assessment results (average, min, max, distribution). Teachers only see their own assessments.",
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
    roles: ["student"],
    kind: "gateway",
    args: { ...range },
  },
  {
    name: "get_schedule",
    description: "Timetable visible to the user.",
    roles: ALL,
    kind: "gateway",
    args: { class_id: { type: "uuid", optional: true }, day_of_week: { type: "int", min: 0, max: 6, optional: true } },
  },
  {
    name: "platform_help",
    description: "Explains what the assistant can do for the user's role and how to ask for it.",
    roles: ALL,
    kind: "local",
    args: { topic: { type: "string", maxLen: 200 } },
    run: (ctx, args) => ({
      topic: args.topic,
      role: ctx.role,
      assistant_can: TOOLS.filter((t) => t.roles.includes(ctx.role) && t.name !== "platform_help").map((t) => ({ tool: t.name, what: t.description })),
      note: "The assistant is read-only in this version: it never edits data, publishes or sends anything.",
    }),
  },
  {
    name: "draft_announcement",
    description: "Prepares an announcement DRAFT. It is NOT published and nothing is sent.",
    roles: ["institution_admin"],
    kind: "local",
    args: {
      title: { type: "string", minLen: 1, maxLen: 150 },
      body: { type: "string", minLen: 1, maxLen: 2000 },
      class_id: { type: "uuid", optional: true },
    },
    run: (_ctx, args) => ({ draft: { ...args, published: false }, status: "draft_not_published" }),
  },
];

export const toolByName = (name: string): ToolDef | undefined => TOOLS.find((t) => t.name === name);

/** Effective permission = agent allows ∩ tool allows the role ∩ token scope carries it. */
export function allowedTools(agentTools: readonly string[], role: Role, scopes: readonly string[]): ToolDef[] {
  return TOOLS.filter((t) => agentTools.includes(t.name) && t.roles.includes(role) && scopes.includes(`tool:${t.name}`));
}

export const toSchema = (t: ToolDef): ToolSchema => ({ name: t.name, description: t.description, inputSchema: toJsonSchema(t.args) });
export const validateToolArgs = (t: ToolDef, input: unknown) => parseArgs(t.args, input);
