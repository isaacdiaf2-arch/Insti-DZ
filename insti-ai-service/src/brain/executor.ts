import type { ApprovalEngine } from "../approvals.ts";
import { safeAudit, type AuditStore } from "../audit.ts";
import { HttpError, type Claims } from "../types.ts";

export type ActionLevel = "standard" | "strict";
export type ActionCtx = { claims: Claims; token: string; gatewayCall: (tool: string, args: Record<string, unknown>) => Promise<unknown>; signal?: AbortSignal };

/** Anything destructive, permission-related or financial is "strict" by NAME, so a future tool cannot be registered softer. */
const STRICT_NAME = /^(delete_|remove_|purge_|change_role|grant_|revoke_|set_permission|payment_|refund_|invoice_|charge_)/;
export const levelFor = (action: string): ActionLevel => (STRICT_NAME.test(action) ? "strict" : "standard");
export const STEP_UP_MAX_AGE_S = 120;
export const confirmPhrase = (approvalId: string) => `CONFIRM ${approvalId.slice(0, 8)}`;

export type ActionHandler = {
  action: string;
  level: ActionLevel;
  /** Roles that may approve/execute. Checked again at execution time against the verified token. */
  roles: readonly string[];
  /** Re-checks the live state (permissions, target still exists, not changed since the proposal). Throw HttpError(409,"state_changed") to abort. */
  revalidate(ctx: ActionCtx, payload: Record<string, unknown>): Promise<void>;
  /** Performs the change through an authorised platform write path. */
  execute(ctx: ActionCtx, payload: Record<string, unknown>): Promise<unknown>;
};

export class ActionRegistry {
  private handlers = new Map<string, ActionHandler>();
  register(h: ActionHandler) {
    if (levelFor(h.action) === "strict" && h.level !== "strict") throw new Error(`action ${h.action} must be registered as strict`);
    this.handlers.set(h.action, h);
  }
  get(action: string) {
    return this.handlers.get(action);
  }
  names(): ReadonlySet<string> {
    return new Set(this.handlers.keys());
  }
}

export class ApprovalExecutor {
  private approvals: ApprovalEngine;
  private registry: ActionRegistry;
  private audit: AuditStore;
  private now: () => number;
  constructor(approvals: ApprovalEngine, registry: ActionRegistry, audit: AuditStore, now: () => number = Date.now) {
    this.approvals = approvals;
    this.registry = registry;
    this.audit = audit;
    this.now = now;
  }

  /**
   * Execution-time pipeline. Nothing is trusted from proposal time:
   * owner + handler + role + (strict: fresh login + typed confirmation) + live revalidation, THEN atomic consume, THEN execute.
   */
  async decide(p: { approvalId: string; decision: "approve" | "reject"; confirm?: string }, ctx: ActionCtx): Promise<{ status: "executed" | "rejected"; result?: unknown }> {
    const c = ctx.claims;
    const base = { userId: c.sub, institutionId: c.inst, role: c.role };
    const pending = await this.approvals.peek(p.approvalId, c.sub, c.inst);
    if (!pending) throw new HttpError(404, "approval_not_found");

    if (p.decision === "reject") {
      await this.approvals.approve(p.approvalId, c.sub, c.inst); // consuming == closing it; nothing is executed
      await safeAudit(this.audit, { ...base, event: "approval_rejected", tool: pending.action, status: "ok", detail: { approvalId: pending.id } });
      return { status: "rejected" };
    }

    const h = this.registry.get(pending.action);
    if (!h) throw new HttpError(501, "executor_unavailable"); // checked BEFORE consuming: the approval is not burned
    if (!h.roles.includes(c.role)) {
      await safeAudit(this.audit, { ...base, event: "action_failed", tool: pending.action, status: "denied", detail: { code: "role_not_allowed" } });
      throw new HttpError(403, "role_not_allowed");
    }
    if (h.level === "strict") {
      if (p.confirm !== confirmPhrase(pending.id)) throw new HttpError(400, "confirmation_required");
      if (this.now() / 1000 - c.iat > STEP_UP_MAX_AGE_S) throw new HttpError(401, "recent_auth_required");
    }
    try {
      await h.revalidate(ctx, pending.payload);
    } catch (e) {
      await safeAudit(this.audit, { ...base, event: "action_failed", tool: pending.action, status: "denied", detail: { code: e instanceof HttpError ? e.code : "revalidation_failed", stage: "revalidate" } });
      throw e instanceof HttpError ? e : new HttpError(409, "state_changed");
    }
    await this.approvals.approve(p.approvalId, c.sub, c.inst); // atomic: second call -> 409 approval_already_used
    await safeAudit(this.audit, { ...base, event: "approval_granted", tool: pending.action, status: "ok", detail: { approvalId: pending.id, level: h.level } });
    try {
      const result = await h.execute(ctx, pending.payload);
      await safeAudit(this.audit, { ...base, event: "action_executed", tool: pending.action, status: "ok", detail: { approvalId: pending.id } });
      return { status: "executed", result };
    } catch (e) {
      await safeAudit(this.audit, { ...base, event: "action_failed", tool: pending.action, status: "error", detail: { code: e instanceof HttpError ? e.code : "execution_failed", stage: "execute" } });
      throw e instanceof HttpError ? e : new HttpError(502, "execution_failed");
    }
  }
}
