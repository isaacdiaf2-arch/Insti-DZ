import { randomUUID } from "node:crypto";
import { PiiMap } from "../redact.ts";
import { HttpError, type Claims, type Role } from "../types.ts";

/**
 * Memory Engine, three levels:
 *  - general        : shared, institution-independent knowledge. Never written from a user request.
 *  - institutional  : one memory per institution. Written/corrected/deleted by institution_admin only.
 *  - conversational : per (institution, user). The owner can read/correct/delete it.
 *
 * Isolation rule: EVERY store call carries (institutionId, userId) from verified token claims; a row of another
 * institution is indistinguishable from a missing row (404), never 403.
 */
export type MemoryLevel = "general" | "institutional" | "conversational";

export type MemoryEntry = {
  id: string;
  level: MemoryLevel;
  institutionId: string | null; // null only for general
  ownerUserId: string | null; // set only for conversational
  key: string;
  value: string;
  visibleTo: readonly Role[]; // roles that may read it (institutional)
  version: number;
  createdAt: number;
  updatedAt: number;
  expiresAt: number;
};

export interface MemoryStore {
  put(e: MemoryEntry): Promise<void>;
  get(id: string): Promise<MemoryEntry | undefined>;
  list(): Promise<MemoryEntry[]>;
  remove(id: string): Promise<boolean>;
}

export class InMemoryMemoryStore implements MemoryStore {
  private rows = new Map<string, MemoryEntry>();
  async put(e: MemoryEntry) {
    this.rows.set(e.id, { ...e });
  }
  async get(id: string) {
    const r = this.rows.get(id);
    return r ? { ...r } : undefined;
  }
  async list() {
    return [...this.rows.values()].map((r) => ({ ...r }));
  }
  async remove(id: string) {
    return this.rows.delete(id);
  }
}

const DAY = 86_400_000;
export const RETENTION_DAYS = { general: 3650, institutional: 365, conversational: 30 } as const;
export const MAX_VALUE_CHARS = 2000;
const KEY = /^[a-z][a-z0-9_.-]{1,63}$/;

export type MemoryAudit = (event: "memory_written" | "memory_corrected" | "memory_deleted", c: Claims, detail: Record<string, unknown>) => Promise<void> | void;

export class MemoryEngine {
  private store: MemoryStore;
  private now: () => number;
  private audit: MemoryAudit;
  constructor(store: MemoryStore, opts: { now?: () => number; audit?: MemoryAudit } = {}) {
    this.store = store;
    this.now = opts.now ?? Date.now;
    this.audit = opts.audit ?? (() => {});
  }

  /** Seeds general knowledge at boot. Not reachable from any request path. */
  async seedGeneral(key: string, value: string): Promise<void> {
    const t = this.now();
    await this.store.put({ id: randomUUID(), level: "general", institutionId: null, ownerUserId: null, key, value, visibleTo: ["institution_admin", "teacher", "student"], version: 1, createdAt: t, updatedAt: t, expiresAt: t + RETENTION_DAYS.general * DAY });
  }

  /** Data minimisation: no personal data, secrets or oversized blobs are ever stored. */
  private validate(key: string, value: string) {
    if (!KEY.test(key)) throw new HttpError(400, "invalid_memory_key");
    if (typeof value !== "string" || value.trim().length === 0 || value.length > MAX_VALUE_CHARS) throw new HttpError(400, "invalid_memory_value");
    if (new PiiMap().redact(value) !== value) throw new HttpError(422, "memory_rejected_sensitive");
  }

  private canWrite(c: Claims, level: MemoryLevel) {
    if (level === "general") return false;
    if (level === "institutional") return c.role === "institution_admin";
    return true;
  }

  private visible(c: Claims, e: MemoryEntry): boolean {
    if (e.expiresAt <= this.now()) return false;
    if (e.level === "general") return true;
    if (e.institutionId !== c.inst) return false;
    if (e.level === "conversational") return e.ownerUserId === c.sub;
    return e.visibleTo.includes(c.role);
  }

  async remember(c: Claims, level: Exclude<MemoryLevel, "general">, key: string, value: string, opts: { visibleTo?: readonly Role[]; retentionDays?: number } = {}): Promise<MemoryEntry> {
    if (!this.canWrite(c, level)) throw new HttpError(403, "memory_write_forbidden");
    this.validate(key, value);
    const days = Math.min(opts.retentionDays ?? RETENTION_DAYS[level], RETENTION_DAYS[level]);
    const t = this.now();
    // same (scope, key) => correction instead of a duplicate
    const existing = (await this.store.list()).find((e) => e.level === level && e.institutionId === c.inst && e.key === key && (level === "institutional" || e.ownerUserId === c.sub) && e.expiresAt > t);
    if (existing) return this.correct(c, existing.id, value);
    const entry: MemoryEntry = {
      id: randomUUID(),
      level,
      institutionId: c.inst,
      ownerUserId: level === "conversational" ? c.sub : null,
      key,
      value,
      visibleTo: level === "institutional" ? (opts.visibleTo ?? ["institution_admin", "teacher"]) : [c.role],
      version: 1,
      createdAt: t,
      updatedAt: t,
      expiresAt: t + days * DAY,
    };
    await this.store.put(entry);
    await this.audit("memory_written", c, { level, key, id: entry.id });
    return entry;
  }

  async recall(c: Claims, opts: { level?: MemoryLevel; query?: string } = {}): Promise<MemoryEntry[]> {
    const q = opts.query?.toLowerCase();
    return (await this.store.list())
      .filter((e) => this.visible(c, e) && (!opts.level || e.level === opts.level))
      .filter((e) => !q || e.key.includes(q) || e.value.toLowerCase().includes(q))
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }

  private async mutable(c: Claims, id: string): Promise<MemoryEntry> {
    const e = await this.store.get(id);
    if (!e || !this.visible(c, e)) throw new HttpError(404, "memory_not_found"); // cross-tenant looks like "missing"
    if (e.level === "general") throw new HttpError(403, "memory_write_forbidden");
    if (e.level === "institutional" && c.role !== "institution_admin") throw new HttpError(403, "memory_write_forbidden");
    return e;
  }

  async correct(c: Claims, id: string, value: string): Promise<MemoryEntry> {
    const e = await this.mutable(c, id);
    this.validate(e.key, value);
    const next = { ...e, value, version: e.version + 1, updatedAt: this.now() };
    await this.store.put(next);
    await this.audit("memory_corrected", c, { level: e.level, key: e.key, id, version: next.version });
    return next;
  }

  async forget(c: Claims, id: string): Promise<void> {
    const e = await this.mutable(c, id);
    await this.store.remove(id);
    await this.audit("memory_deleted", c, { level: e.level, key: e.key, id });
  }

  /** Right to erasure for the caller's own conversational memory. */
  async forgetMyConversations(c: Claims): Promise<number> {
    let n = 0;
    for (const e of await this.store.list()) {
      if (e.level === "conversational" && e.institutionId === c.inst && e.ownerUserId === c.sub && (await this.store.remove(e.id))) n++;
    }
    if (n) await this.audit("memory_deleted", c, { level: "conversational", count: n });
    return n;
  }

  /** Retention job: physically removes expired rows. */
  async purgeExpired(): Promise<number> {
    let n = 0;
    const t = this.now();
    for (const e of await this.store.list()) if (e.expiresAt <= t && (await this.store.remove(e.id))) n++;
    return n;
  }
}
