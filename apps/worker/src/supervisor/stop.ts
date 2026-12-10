import type { SpawnedProcess } from './spawner.js';

export const TERM_GRACE_MS = 10_000;
export const EXIT_WAIT_MS = 20_000;

export interface StopTimings {
  termGraceMs?: number;
  exitWaitMs?: number;
}

type Exit = { code: number | null; signal: string | null };

const after = (ms: number): Promise<'timeout'> =>
  new Promise((resolve) => {
    setTimeout(() => resolve('timeout'), ms).unref();
  });

/**
 * The stop path (08 §3): SIGTERM to the process group, SIGKILL after the grace period, then wait
 * up to 20 s for the exit. Returns the observed exit, or null when none was observed.
 */
export async function stopProcess(
  proc: SpawnedProcess,
  timings: StopTimings = {},
): Promise<Exit | null> {
  proc.signal('SIGTERM');
  const first = await Promise.race([proc.exit, after(timings.termGraceMs ?? TERM_GRACE_MS)]);
  if (first !== 'timeout') return first;
  proc.signal('SIGKILL');
  const second = await Promise.race([proc.exit, after(timings.exitWaitMs ?? EXIT_WAIT_MS)]);
  return second === 'timeout' ? null : second;
}
