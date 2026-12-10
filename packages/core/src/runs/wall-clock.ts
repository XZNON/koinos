/** A `run.paused_provider` or `run.running` event of a run, in time order. */
export interface PauseEvent {
  kind: 'run.paused_provider' | 'run.running';
  at: Date;
}

/**
 * Wall-clock time a run has used (08 §8, ruling 10 on #23): `now - startedAt` minus every interval
 * from a `run.paused_provider` event to the next `run.running` (an open interval runs to `now`).
 */
export function wallClockElapsedMs(startedAt: Date, now: Date, events: PauseEvent[]): number {
  let paused = 0;
  let since: Date | null = null;
  for (const e of [...events].sort((a, b) => a.at.getTime() - b.at.getTime())) {
    if (e.kind === 'run.paused_provider' && since === null) since = e.at;
    if (e.kind === 'run.running' && since !== null) {
      paused += Math.max(0, e.at.getTime() - Math.max(since.getTime(), startedAt.getTime()));
      since = null;
    }
  }
  if (since !== null)
    paused += Math.max(0, now.getTime() - Math.max(since.getTime(), startedAt.getTime()));
  return Math.max(0, now.getTime() - startedAt.getTime() - paused);
}

/** 00:05 UTC of the day after `now` (08 §5, DN-7/DN-12): when a daily-ceiling refusal resumes. */
export function nextUtc0005(now: Date): Date {
  return new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1, 0, 5, 0, 0),
  );
}
