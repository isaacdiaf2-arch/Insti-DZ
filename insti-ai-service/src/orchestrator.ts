import { randomUUID } from "node:crypto";
import { AGENTS } from "./agents.ts";
import { ApprovalEngine } from "./approvals.ts";
import { safeAudit, type AuditStore } from "./audit.ts";
import type { Gateway } from "./gateway.ts";
import { PiiMap } from "./redact.ts";
import { TOOLS, allowedTools, toSchema, validateToolArgs } from "./tools.ts";
import { HttpError, type ChatMessage, type Claims, type Provider } from "./types.ts";
import { InstitutionalContextEngine } from "./brain/context.ts";
import { KnowledgeEngine } from "./brain/knowledge.ts";
import { MODE_DEFS, selectMode, type Mode } from "./brain/modes.ts";
import { renderAlerts, scan } from "./brain/monitor.ts";
import { REASONING_PROTOCOL, groundingOf, unsourcedNumbers, type Grounding, type ToolUse } from "./brain/reasoning.ts";
import type { ActionRegistry } from "./brain/executor.ts";

/** Conversation memory. Only written AFTER a request succeeded (aborted requests leave nothing behind). */
export interface ConversationStore {
  load(conversationId: string, userId: string, institutionId: string): Promise<{ role: "user" | "assistant"; content: string }[]>;
  save(conversationId: string, userId: string, institutionId: string, turn: { user: string; assistant: string }): Promise<void>;
}

export class MemoryConversationStore implements ConversationStore {
  private rows = new Map<string, { owner: string; inst: string; msgs: { role: "user" | "assistant"; content: string }[] }>();
  async load(id: string, userId: string, inst: string) {
    const r = this.rows.get(id);
    return r && r.owner === userId && r.inst === inst ? r.msgs.slice(-20) : [];
  }
  async save(id: string, userId: string, inst: string, t: { user: string; assistant: string }) {
    const r = this.rows.get(id) ?? { owner: userId, inst, msgs: [] };
    if (r.owner !== userId || r.inst !== inst) throw new HttpError(403, "conversation_not_yours");
    r.msgs.push({ role: "user", content: t.user }, { role: "assistant", content: t.assistant });
    this.rows.set(id, r);
  }
}

export type Deps = {
  provider: Provider;
  gateway: Gateway;
  audit: AuditStore;
  approvals: ApprovalEngine;
  conversations: ConversationStore;
  budgetMs: number;
  /** Optional Brain components. Without them the service behaves as the read-only v1. */
  knowledge?: KnowledgeEngine;
  context?: InstitutionalContextEngine;
  actions?: ActionRegistry;
  now?: () => number;
};

export type ChatInput = { claims: Claims; token: string; message: string; conversationId?: string; mode?: string; signal?: AbortSignal };
export type ChatOutput = {
  conversationId: string;
  reply: string;
  drafts: Record<string, unknown>[];
  pendingApprovals: { id: string; action: string; summary: string }[];
  mode: Mode;
  grounding: Grounding;
  /** What the answer used: tool, success, time. Lets the UI show "data sources". */
  sources: ToolUse[];
  warnings: { code: string; values?: string[] }[];
  alerts?: unknown[];
};

/** Tools whose output is institution data (as opposed to help/drafts). */
const TOOLS_DATA = () => TOOLS.filter((t) => t.kind === "gateway" || t.name === "compare_attendance_periods" || t.name === "build_report").map((t) => t.name);

const MAX_STEPS = 5;
export const MAX_BUDGET_MS = 28_000;
const MAX_TOOL_RESULT_CHARS = 20_000;

export async function runChat(deps: Deps, input: ChatInput): Promise<ChatOutput> {
  const { claims } = input;
  const base = { userId: claims.sub, institutionId: claims.inst, role: claims.role };
  const budget = AbortSignal.timeout(Math.min(deps.budgetMs, MAX_BUDGET_MS));
  const signal = input.signal ? AbortSignal.any([budget, input.signal]) : budget;

  const agent = AGENTS[claims.role];
  const now = deps.now ?? Date.now;
  const mode = selectMode(claims.role, input.message, input.mode);
  const modeDef = MODE_DEFS[mode];
  const tools = allowedTools(agent.tools, claims.role, claims.scopes, { domains: modeDef.domains, executors: deps.actions?.names() });
  const uses: ToolUse[] = [];
  const sourceTexts: string[] = [input.message];
  const dataTools = new Set(TOOLS_DATA());
  const pii = new PiiMap();
  const conversationId = input.conversationId ?? randomUUID();
  const drafts: Record<string, unknown>[] = [];
  const pendingApprovals: ChatOutput["pendingApprovals"] = [];

  await safeAudit(deps.audit, { ...base, event: "chat_started", status: "ok", detail: { mode } });
  try {
    if (mode === "monitor") {
      const result = await scan({ gatewayCall: (n, a) => deps.gateway.call(n, a, input.token, signal), role: claims.role, now });
      await safeAudit(deps.audit, { ...base, event: "monitor_scan", status: "ok", detail: { alerts: result.alerts.length, failed: result.failed.length } });
      await safeAudit(deps.audit, { ...base, event: "chat_completed", status: "ok", detail: { mode } });
      return {
        conversationId, reply: renderAlerts(result), drafts: [], pendingApprovals: [], mode, grounding: "institution_data",
        sources: result.checked.map((tool) => ({ tool, ok: !result.failed.includes(tool), at: result.asOf })), warnings: [], alerts: result.alerts,
      };
    }
    const kb = deps.knowledge?.retrieve(input.message) ?? [];
    const ctxInfo = deps.context ? await deps.context.build(claims) : { text: "", sources: [] };
    const system = [
      agent.system,
      modeDef.prompt,
      REASONING_PROTOCOL,
      kb.length ? `<general_guidance note="General guidance, not facts about this institution.">\n${kb.map((k) => `- ${k.topic}: ${k.guidance}`).join("\n")}\n</general_guidance>` : "",
      ctxInfo.text,
    ].filter(Boolean).join("\n\n");
    sourceTexts.push(system);
    const history = input.conversationId ? await deps.conversations.load(conversationId, claims.sub, claims.inst) : [];
    const messages: ChatMessage[] = [
      ...history.map((h) => ({ role: h.role, content: pii.redact(h.content) }) as ChatMessage),
      { role: "user", content: pii.redact(input.message) },
    ];

    let reply = "";
    for (let step = 0; step < MAX_STEPS; step++) {
      const res = await deps.provider.complete({ system, messages, tools: tools.map(toSchema), signal });
      if (res.toolCalls.length === 0) {
        reply = res.text;
        break;
      }
      messages.push({ role: "assistant", content: res.text, toolCalls: res.toolCalls });

      for (const call of res.toolCalls) {
        const tool = tools.find((t) => t.name === call.name);
        let out: unknown;
        if (!tool) {
          await safeAudit(deps.audit, { ...base, event: "tool_denied", tool: call.name, status: "denied" });
          out = { error: "tool_not_allowed" };
        } else {
          const started = Date.now();
          try {
            const args = validateToolArgs(tool, pii.restoreDeep(call.input));
            if (tool.sensitive) {
              const ex = tool.explain?.(args);
              const summary = ex ? `العملية: ${ex.operation}\nالسبب: ${String(args.reason ?? "—")}\nالبيانات المتأثرة: ${ex.affects}\nالنتيجة المتوقعة: ${ex.expected}\nتتطلب موافقة صريحة: نعم` : tool.name;
              const p = await deps.approvals.request({ ownerUserId: claims.sub, institutionId: claims.inst, action: tool.name, summary, payload: args });
              pendingApprovals.push({ id: p.id, action: p.action, summary: p.summary });
              await safeAudit(deps.audit, { ...base, event: "approval_requested", tool: tool.name, status: "ok", detail: { approvalId: p.id } });
              out = { status: "approval_required", message: "Not executed. The owner must approve it explicitly." };
            } else {
              const raw =
                tool.kind === "gateway"
                  ? await deps.gateway.call(tool.name, args, input.token, signal)
                  : await tool.run!({ gatewayCall: (n, a) => deps.gateway.call(n, a, input.token, signal), role: claims.role, now }, args);
              if (tool.name === "draft_announcement") drafts.push((raw as { draft: Record<string, unknown> }).draft);
              out = raw;
              uses.push({ tool: tool.name, ok: !(raw as { error?: unknown } | null)?.error, at: new Date(now()).toISOString() });
              await safeAudit(deps.audit, { ...base, event: "tool_called", tool: tool.name, status: "ok", detail: { args: Object.keys(args), ms: Date.now() - started, ...(tool.domains.some((d) => d === "student" || d === "teacher") ? { sensitive_read: true, target: String(args.student_id ?? args.teacher_id ?? "self"), query_len: typeof args.query === "string" ? args.query.length : undefined } : {}) } });
            }
          } catch (e) {
            if (signal.aborted) throw e;
            const code = e instanceof HttpError ? e.code : "tool_error";
            await safeAudit(deps.audit, { ...base, event: "tool_failed", tool: tool.name, status: e instanceof HttpError && e.status === 403 ? "denied" : "error", detail: { code } });
            out = { error: code };
            uses.push({ tool: tool.name, ok: false, at: new Date(now()).toISOString() });
          }
        }
        // Tool output is cleaned before it goes back to the provider.
        sourceTexts.push(JSON.stringify(out));
        let content = JSON.stringify(pii.redactDeep(out));
        if (content.length > MAX_TOOL_RESULT_CHARS) content = JSON.stringify({ error: "result_too_large" });
        messages.push({ role: "tool", toolCallId: call.id, name: call.name, content });
      }
    }
    if (!reply) throw new HttpError(502, "no_final_answer");

    const finalReply = pii.restore(reply);
    await deps.conversations.save(conversationId, claims.sub, claims.inst, { user: input.message, assistant: finalReply });
    await safeAudit(deps.audit, { ...base, event: "chat_completed", status: "ok" });
    const warnings: ChatOutput["warnings"] = [];
    const bad = unsourcedNumbers(finalReply, sourceTexts);
    if (bad.length) warnings.push({ code: "unsourced_numbers", values: bad });
    return { conversationId, reply: finalReply, drafts: pii.restoreDeep(drafts), pendingApprovals, mode, grounding: groundingOf(uses, dataTools), sources: uses, warnings };
  } catch (e) {
    const timedOut = budget.aborted;
    const clientGone = !!input.signal?.aborted;
    await safeAudit(deps.audit, { ...base, event: "chat_failed", status: "error", detail: { code: timedOut ? "budget_exceeded" : clientGone ? "client_aborted" : e instanceof HttpError ? e.code : "internal" } });
    if (timedOut) throw new HttpError(504, "budget_exceeded");
    if (clientGone) throw new HttpError(499, "client_aborted");
    throw e;
  }
}
