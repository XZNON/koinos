export const BREAKER_THRESHOLD = 5;
export const BREAKER_OPEN_MS = 30_000;

interface State {
  failures: number;
  /** When the breaker opened; null while closed. */
  openedAt: number | null;
  /** A half-open trial call is in flight. */
  trial: boolean;
}

/**
 * A circuit breaker per provider, in memory (one `web` process, 02; 08 §5). It opens after
 * `BREAKER_THRESHOLD` consecutive failures and stays open for `BREAKER_OPEN_MS`; calls then fail
 * fast without a provider request. After that one half-open trial is allowed: success closes it,
 * failure opens it again. The clock is injectable.
 */
export class Breakers {
  private readonly states = new Map<string, State>();

  constructor(
    private readonly now: () => number = Date.now,
    private readonly threshold = BREAKER_THRESHOLD,
    private readonly openMs = BREAKER_OPEN_MS,
  ) {}

  private state(provider: string): State {
    let s = this.states.get(provider);
    if (!s) {
      s = { failures: 0, openedAt: null, trial: false };
      this.states.set(provider, s);
    }
    return s;
  }

  /**
   * Whether a provider request may be made now, and whether this caller holds the half-open
   * trial (only the holder may `release` it).
   */
  acquire(provider: string): { allowed: boolean; trial: boolean } {
    const s = this.state(provider);
    if (s.openedAt === null) return { allowed: true, trial: false };
    if (this.now() - s.openedAt < this.openMs || s.trial) return { allowed: false, trial: false };
    s.trial = true;
    return { allowed: true, trial: true };
  }

  /** True when a provider request may be made now; a true after the open period claims the trial. */
  allow(provider: string): boolean {
    return this.acquire(provider).allowed;
  }

  success(provider: string): void {
    this.states.set(provider, { failures: 0, openedAt: null, trial: false });
  }

  /** Ends the trial its holder began without a success or failure (a client abort): the next call may try. */
  release(provider: string, heldTrial: boolean): void {
    if (!heldTrial) return;
    const s = this.states.get(provider);
    if (s) s.trial = false;
  }

  failure(provider: string): void {
    const s = this.state(provider);
    s.failures += 1;
    s.trial = false;
    if (s.failures >= this.threshold) s.openedAt = this.now();
  }
}
