// Fixed-window in-memory rate limiter. Sufficient for the single-server MVP (ADR-0002);
// state is lost on restart, which only ever makes the limiter more permissive for one window.

export interface RateLimitResult {
  allowed: boolean;
  retryAfterSec: number;
}

interface Window {
  start: number;
  count: number;
}

export class RateLimiter {
  private readonly windows = new Map<string, Window>();
  private lastSweep = 0;

  constructor(
    private readonly limit: number,
    private readonly windowMs: number,
    private readonly maxKeys = 100_000,
    private readonly now: () => number = Date.now,
  ) {}

  hit(key: string): RateLimitResult {
    const t = this.now();
    this.sweep(t);
    let w = this.windows.get(key);
    if (w === undefined || t - w.start >= this.windowMs) {
      if (w === undefined && this.windows.size >= this.maxKeys) {
        // Evict the oldest key (Map keeps insertion order) to bound memory.
        const oldest = this.windows.keys().next();
        if (oldest.done !== true) this.windows.delete(oldest.value);
      }
      w = { start: t, count: 0 };
      this.windows.delete(key);
      this.windows.set(key, w);
    }
    w.count += 1;
    if (w.count > this.limit) {
      return { allowed: false, retryAfterSec: Math.max(1, Math.ceil((w.start + this.windowMs - t) / 1000)) };
    }
    return { allowed: true, retryAfterSec: 0 };
  }

  /** Like `hit` without counting: is this key already at its limit? */
  blocked(key: string): RateLimitResult {
    const t = this.now();
    const w = this.windows.get(key);
    if (w === undefined || t - w.start >= this.windowMs || w.count < this.limit) return { allowed: true, retryAfterSec: 0 };
    return { allowed: false, retryAfterSec: Math.max(1, Math.ceil((w.start + this.windowMs - t) / 1000)) };
  }

  private sweep(t: number): void {
    if (t - this.lastSweep < this.windowMs) return;
    this.lastSweep = t;
    for (const [key, w] of this.windows) {
      if (t - w.start >= this.windowMs) this.windows.delete(key);
    }
  }
}
