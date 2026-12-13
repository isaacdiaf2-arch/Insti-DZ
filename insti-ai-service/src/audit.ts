import { randomUUID } from "node:crypto";

export type AuditEvent =
  | "chat_started"
  | "chat_completed"
  | "chat_failed"
  | "tool_called"
  | "tool_denied"
  | "tool_failed"
  | "approval_requested"
  | "approval_consumed"
  | "approval_rejected"
  | "approval_granted"
  | "action_executed"
  | "action_failed"
  | "memory_written"
  | "memory_corrected"
  | "memory_deleted"
  | "monitor_scan";

export type AuditEntry = {
  id: string;
  at: string;
  userId: string;
  institutionId: string;
  role: string;
  event: AuditEvent;
  tool?: string;
  status: "ok" | "denied" | "error";
  /** Metadata only (argument NAMES, durations, error codes). Never message text, results or secrets. */
  detail?: Record<string, unknown>;
};

/** Append-only by construction: the interface offers no update or delete. */
export interface AuditStore {
  append(entry: Omit<AuditEntry, "id" | "at">): Promise<void>;
}

export class MemoryAuditStore implements AuditStore {
  private rows: readonly AuditEntry[] = [];
  async append(e: Omit<AuditEntry, "id" | "at">): Promise<void> {
    const row: AuditEntry = Object.freeze({ ...e, id: randomUUID(), at: new Date().toISOString() });
    this.rows = Object.freeze([...this.rows, row]);
  }
  list(): readonly AuditEntry[] {
    return this.rows;
  }
}

/** Audit must never take the chat down: failures are logged to stderr and swallowed. */
export async function safeAudit(store: AuditStore, e: Omit<AuditEntry, "id" | "at">): Promise<void> {
  try {
    await store.append(e);
  } catch (err) {
    console.error("[audit] append failed:", (err as Error)?.message);
  }
}
