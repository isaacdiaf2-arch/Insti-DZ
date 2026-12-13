import { randomUUID } from "node:crypto";
import { HttpError } from "./types.ts";

export type PendingAction = {
  id: string;
  ownerUserId: string;
  institutionId: string;
  action: string;
  summary: string;
  payload: Record<string, unknown>;
  expiresAt: number;
  consumedAt: number | null;
};

export interface ApprovalStore {
  insert(a: PendingAction): Promise<void>;
  /** Must be atomic: only ONE caller may ever get the row back. */
  /** Read without consuming (ownership enforced: a foreign row looks like "not_found"). */
  peek(id: string, userId: string, institutionId: string): Promise<PendingAction | undefined>;
  consumeIfValid(id: string, userId: string, institutionId: string, now: number): Promise<PendingAction | "not_found" | "not_owner" | "expired" | "already_used">;
}

export class MemoryApprovalStore implements ApprovalStore {
  private rows = new Map<string, PendingAction>();
  async insert(a: PendingAction) {
    this.rows.set(a.id, { ...a });
  }
  async peek(id: string, userId: string, institutionId: string) {
    const r = this.rows.get(id);
    return r && r.ownerUserId === userId && r.institutionId === institutionId ? { ...r } : undefined;
  }
  async consumeIfValid(id: string, userId: string, institutionId: string, now: number) {
    // single synchronous block == atomic in JS; a SQL store uses UPDATE ... WHERE ... RETURNING
    const r = this.rows.get(id);
    if (!r) return "not_found" as const;
    if (r.ownerUserId !== userId || r.institutionId !== institutionId) return "not_owner" as const;
    if (r.consumedAt !== null) return "already_used" as const;
    if (r.expiresAt <= now) return "expired" as const;
    r.consumedAt = now;
    return { ...r };
  }
}

/** Tools flagged `sensitive` never execute directly: they produce a pending action that only its owner can approve once. */
export class ApprovalEngine {
  private store: ApprovalStore;
  private ttlMs: number;
  private now: () => number;
  constructor(store: ApprovalStore, opts: { ttlMs?: number; now?: () => number } = {}) {
    this.store = store;
    this.ttlMs = opts.ttlMs ?? 10 * 60_000;
    this.now = opts.now ?? Date.now;
  }

  async request(p: { ownerUserId: string; institutionId: string; action: string; summary: string; payload: Record<string, unknown> }): Promise<PendingAction> {
    const a: PendingAction = { id: randomUUID(), ...p, expiresAt: this.now() + this.ttlMs, consumedAt: null };
    await this.store.insert(a);
    return a;
  }

  async peek(id: string, userId: string, institutionId: string) {
    return this.store.peek(id, userId, institutionId);
  }

  async approve(id: string, userId: string, institutionId: string): Promise<PendingAction> {
    const r = await this.store.consumeIfValid(id, userId, institutionId, this.now());
    if (typeof r === "string") {
      const status = r === "not_found" ? 404 : r === "not_owner" ? 403 : 409;
      throw new HttpError(status, `approval_${r}`);
    }
    return r;
  }
}
