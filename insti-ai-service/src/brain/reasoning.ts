import type { Mode } from "./modes.ts";

/**
 * Reasoning Engine. The thinking itself is done by the provider model; this component owns everything around it that
 * must be deterministic and testable: the reasoning protocol, whether an answer is grounded in institution data, and a
 * guard against figures that have no source.
 */
export const REASONING_PROTOCOL = `Reasoning protocol (apply silently, show the result):
1. Restate the goal in one line.
2. Separate FACTS (from tool results, with period and source) from ASSUMPTIONS and HYPOTHESES.
3. For problems: list probable causes, and what data would confirm or reject each.
4. Offer options with trade-offs; then recommend one, with a next step and how to measure it.
5. If data is missing or thin, say so and lower your confidence. Never invent figures, names or records.
6. Decisions about students or teachers stay with humans; never propose automatic punishment.`;

export type Grounding = "institution_data" | "general_advice" | "mixed";
export type ToolUse = { tool: string; ok: boolean; at: string; period?: unknown };

export function groundingOf(uses: readonly ToolUse[], dataTools: ReadonlySet<string>): Grounding {
  const data = uses.filter((u) => u.ok && dataTools.has(u.tool)).length;
  const attempted = uses.length;
  if (data === 0) return "general_advice";
  return attempted > data ? "mixed" : "institution_data";
}

const NUM = /(?<![\w./-])\d+(?:[.,]\d+)?\s?%?(?![\w/-])/g;
/**
 * Numbers in a reply that appear neither in the user's message nor in any tool result are "unsourced".
 * Small integers (<=10, list numbering, ordinal steps) and years are ignored.
 */
export function unsourcedNumbers(reply: string, sourceTexts: readonly string[]): string[] {
  const known = new Set<string>();
  for (const t of sourceTexts) for (const m of t.match(NUM) ?? []) known.add(norm(m));
  const out = new Set<string>();
  for (const m of reply.match(NUM) ?? []) {
    const n = norm(m);
    const v = Number(n);
    if (!Number.isFinite(v) || (Number.isInteger(v) && v <= 10) || (v >= 1900 && v <= 2100)) continue;
    if (!known.has(n)) out.add(m.trim());
  }
  return [...out];
}
const norm = (s: string) => s.replace(/[\s%]/g, "").replace(",", ".").replace(/^0+(?=\d)/, "");

export const modeNeedsData = (m: Mode) => m === "analyst" || m === "monitor";
