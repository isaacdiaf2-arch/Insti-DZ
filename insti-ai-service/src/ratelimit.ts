import { HttpError } from "./types.ts";

export type RateLimitOptions = { perHour: number; maxInFlightPerUser: number; maxInFlightGlobal: number; now?: () => number };

/**
 * In-memory limiter (single instance). Counting and slot reservation happen synchronously in
 * acquire(), so concurrent requests from one user cannot slip past the hourly cap.
 * A multi-instance deployment needs a shared store: tracked as a follow-up.
 */
export class RateLimiter {
  private hits = new Map<string, number[]>();
  private inFlight = new Map<string, number>();
  private globalInFlight = 0;
  private opts: RateLimitOptions;

  constructor(opts: RateLimitOptions) {
    this.opts = opts;
  }

  acquire(userId: string): () => void {
    const now = (this.opts.now ?? Date.now)();
    const recent = (this.hits.get(userId) ?? []).filter((t) => now - t < 3_600_000);
    if (recent.length >= this.opts.perHour) throw new HttpError(429, "rate_limited", "hourly limit reached");
    if ((this.inFlight.get(userId) ?? 0) >= this.opts.maxInFlightPerUser) throw new HttpError(429, "busy", "too many parallel requests");
    if (this.globalInFlight >= this.opts.maxInFlightGlobal) throw new HttpError(503, "overloaded", "service busy");

    recent.push(now);
    this.hits.set(userId, recent);
    this.inFlight.set(userId, (this.inFlight.get(userId) ?? 0) + 1);
    this.globalInFlight++;

    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.globalInFlight--;
      const n = (this.inFlight.get(userId) ?? 1) - 1;
      if (n <= 0) this.inFlight.delete(userId);
      else this.inFlight.set(userId, n);
    };
  }
}
