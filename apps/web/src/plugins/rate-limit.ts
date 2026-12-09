import { HttpError } from '../errors.js';

export interface RateLimits {
  /** `/auth/sign-in` and `/invitations/*`, per IP and per email (06). */
  authPerMinute: number;
  /** Every other route, per principal. */
  principalPerMinute: number;
  /** Injectable clock for tests. */
  now?: () => number;
}

export const DEFAULT_RATE_LIMITS: RateLimits = { authPerMinute: 10, principalPerMinute: 300 };

const WINDOW_MS = 60_000;

/**
 * Fixed-window counter in process memory (one web process, 12 §1). Throws `rate_limited` with
 * `Retry-After` once a key exceeds its limit within the window.
 */
export class RateLimiter {
  private readonly hits = new Map<string, { windowStart: number; count: number }>();

  constructor(private readonly limits: RateLimits) {}

  private now(): number {
    return (this.limits.now ?? Date.now)();
  }

  get authPerMinute(): number {
    return this.limits.authPerMinute;
  }

  get principalPerMinute(): number {
    return this.limits.principalPerMinute;
  }

  consume(key: string, max: number): void {
    const now = this.now();
    let entry = this.hits.get(key);
    if (!entry || now - entry.windowStart >= WINDOW_MS) {
      entry = { windowStart: now, count: 0 };
      this.hits.set(key, entry);
      if (this.hits.size > 10_000) this.sweep(now);
    }
    entry.count += 1;
    if (entry.count > max) {
      const retryAfter = Math.max(1, Math.ceil((entry.windowStart + WINDOW_MS - now) / 1000));
      throw new HttpError('rate_limited', 'Too many requests. Try again shortly.', {
        'Retry-After': String(retryAfter),
      });
    }
  }

  private sweep(now: number): void {
    for (const [key, e] of this.hits) if (now - e.windowStart >= WINDOW_MS) this.hits.delete(key);
  }
}
