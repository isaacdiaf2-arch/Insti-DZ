import { HttpError, type Role } from "../types.ts";

export type Mode = "advisor" | "analyst" | "administrator" | "monitor" | "assistant";
export const MODES: readonly Mode[] = ["advisor", "analyst", "administrator", "monitor", "assistant"];

export type Domain = "student" | "teacher" | "academic" | "attendance" | "administration" | "analytics" | "reporting" | "notification" | "general";

export type ModeDef = {
  id: Mode;
  roles: readonly Role[];
  /** Tool domains the mode may use. "advisor" uses none: it reasons without touching institution data. */
  domains: readonly Domain[];
  prompt: string;
};

export const MODE_DEFS: Record<Mode, ModeDef> = {
  advisor: {
    id: "advisor",
    roles: ["institution_admin", "teacher"],
    domains: ["general"],
    prompt: "MODE advisor: give administrative, pedagogical or strategic advice from general knowledge. You do NOT read institution data in this mode; say so if the user needs figures, and suggest asking for an analysis.",
  },
  analyst: {
    id: "analyst",
    roles: ["institution_admin", "teacher"],
    domains: ["general", "student", "teacher", "academic", "attendance", "analytics"],
    prompt: "MODE analyst: analyse institution data with the tools. State period, sample size and source for every figure. Separate observations from hypotheses.",
  },
  administrator: {
    id: "administrator",
    roles: ["institution_admin"],
    domains: ["general", "administration", "reporting", "notification", "student", "teacher", "academic", "attendance", "analytics"],
    prompt: "MODE administrator: help with reports, drafts and operations. Everything that changes data needs explicit approval; drafts are never sent or published.",
  },
  monitor: {
    id: "monitor",
    roles: ["institution_admin", "teacher"],
    domains: ["attendance", "academic", "analytics"],
    prompt: "MODE monitor: report alerts with source, date and confidence. Never recommend punitive measures.",
  },
  assistant: {
    id: "assistant",
    roles: ["institution_admin", "teacher", "student"],
    domains: ["general", "student", "teacher", "academic", "attendance", "administration", "analytics", "reporting"],
    prompt: "MODE assistant: answer the user's question within their role. Be brief and clear.",
  },
};

export const modesFor = (role: Role): Mode[] => MODES.filter((m) => MODE_DEFS[m].roles.includes(role));

const HINTS: [Mode, RegExp][] = [
  ["monitor", /تنبيه|نبّهني|راقب|alerte|surveill|monitor|alert|watch/i],
  ["administrator", /مسودة|أعدّ تقرير|اعد تقرير|تقرير|إشعار|اشعار|إعلان|اعلان|rapport|notification|annonce|report|announce|draft/i],
  ["analyst", /كم |نسبة|معدل|إحصائ|احصائ|قارن|مقارنة|حلّل|حلل|combien|taux|moyenne|statist|compar|analy|how many|rate|average|trend/i],
  ["advisor", /نصيحة|استشار|كيف أحسّن|كيف احسن|خطة|استراتيج|conseil|comment améliorer|stratég|advice|how can we|improve|strategy|plan/i],
];

/** Picks the first mode the role may use: explicit request wins, then keyword hints, then the role default. */
export function selectMode(role: Role, message: string, requested?: string): Mode {
  const allowed = modesFor(role);
  if (requested) {
    if (!(MODES as readonly string[]).includes(requested)) throw new HttpError(400, "invalid_mode");
    if (!allowed.includes(requested as Mode)) throw new HttpError(403, "mode_not_allowed");
    return requested as Mode;
  }
  for (const [m, re] of HINTS) if (allowed.includes(m) && re.test(message)) return m;
  return "assistant";
}
