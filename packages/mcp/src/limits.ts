/** 07 limits: 60 calls a minute per run token, inputs up to 64 KB. */
export const CALLS_PER_MINUTE = 60;
export const INPUT_MAX_BYTES = 64 * 1024;
/** 07 limits: 120 calls a minute per personal access token. */
export const PAT_CALLS_PER_MINUTE = 120;

/** A sliding one-minute window per run; in memory, one web process (02). */
export class RunRateLimiter {
  private readonly calls = new Map<string, number[]>();

  constructor(
    private readonly now: () => number = Date.now,
    private readonly limit = CALLS_PER_MINUTE,
  ) {}

  /** Counts one call; false when the run is over its limit. */
  take(runId: string): boolean {
    const t = this.now();
    const recent = (this.calls.get(runId) ?? []).filter((at) => t - at < 60_000);
    if (recent.length >= this.limit) {
      this.calls.set(runId, recent);
      return false;
    }
    recent.push(t);
    this.calls.set(runId, recent);
    return true;
  }
}
