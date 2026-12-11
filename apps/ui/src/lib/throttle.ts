/**
 * The 429 back-off (issue #76). When the API says "too many requests" every poller waits until
 * `until` before its next request, so the note "Slow down, retrying in Ns" is the truth. A run of
 * 429s without a success doubles the wait (5, 10, 20, 40, 60 s); the server's `Retry-After` wins
 * when it sends one. A success resets the run.
 */
const START_MS = 5_000;
const MAX_MS = 60_000;

export interface Throttle {
  /** A 429 arrived; `retryAfterSeconds` is the server's `Retry-After`, when present. */
  limited(retryAfterSeconds?: number): void;
  /** A request succeeded. */
  ok(): void;
  /** Milliseconds every poller still has to wait; 0 when not throttled. */
  waitMs(): number;
  subscribe(listener: () => void): () => void;
}

export function createThrottle(now: () => number = Date.now): Throttle {
  let until = 0;
  let run = 0;
  const listeners = new Set<() => void>();
  const notify = () => {
    for (const listener of listeners) listener();
  };
  return {
    limited(retryAfterSeconds) {
      run += 1;
      const own = Math.min(MAX_MS, START_MS * 2 ** (run - 1));
      const wait =
        retryAfterSeconds !== undefined && Number.isFinite(retryAfterSeconds)
          ? Math.min(MAX_MS, Math.max(1, retryAfterSeconds) * 1000)
          : own;
      until = Math.max(until, now() + wait);
      notify();
    },
    ok() {
      if (run === 0) return;
      run = 0;
      notify();
    },
    waitMs: () => Math.max(0, until - now()),
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

/** The tab's one throttle, shared by the client and every poller. */
export const throttle = createThrottle();

/** Parses a `Retry-After` header given in seconds; dates are ignored. */
export function parseRetryAfter(value: string | null | undefined): number | undefined {
  if (!value || !/^\d+$/.test(value.trim())) return undefined;
  return Number(value);
}
