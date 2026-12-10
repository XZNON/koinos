import { GatewayError } from './errors.js';

export const BACKOFF_SECONDS = [2, 4, 8, 16, 30] as const;
export const DEFAULT_PAUSE_MAX_SECONDS = 300;

export interface PauseOptions {
  /** Pause settings of 08 §5; the defaults are production values. */
  pauseMaxSeconds?: number;
  /** Resolves after `ms`, or rejects when `signal` aborts. */
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  now?: () => number;
}

export type GatewayPauseOptions = PauseOptions;

export const realSleep = (ms: number, signal?: AbortSignal): Promise<void> =>
  new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new Error('aborted'));
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(timer);
        reject(new Error('aborted'));
      },
      { once: true },
    );
  });

const isUnavailable = (err: unknown): boolean =>
  err instanceof GatewayError && err.code === 'provider_unavailable';

/**
 * The chat retry loop (08 §5). The first `provider_unavailable` calls `onPause`; the same route is
 * then tried again after 2, 4, 8, 16, 30, 30, … seconds, with no provider switch. A success after a
 * pause calls `onResume`. Once the pause has lasted `pauseMaxSeconds` the last error is thrown. An
 * abort of `signal` ends the loop without another attempt.
 */
export async function withPause<T>(
  options: PauseOptions & {
    attempt: () => Promise<T>;
    onPause: () => Promise<void>;
    onResume: () => Promise<void>;
    signal?: AbortSignal | undefined;
  },
): Promise<T> {
  const sleep = options.sleep ?? realSleep;
  const now = options.now ?? Date.now;
  const maxMs = (options.pauseMaxSeconds ?? DEFAULT_PAUSE_MAX_SECONDS) * 1000;
  let pausedAt: number | null = null;
  for (let i = 0; ; i++) {
    try {
      const result = await options.attempt();
      if (pausedAt !== null) await options.onResume();
      return result;
    } catch (err) {
      if (!isUnavailable(err) || options.signal?.aborted) throw err;
      if (pausedAt === null) {
        pausedAt = now();
        await options.onPause();
      }
      if (now() - pausedAt >= maxMs) throw err;
      const seconds = BACKOFF_SECONDS[Math.min(i, BACKOFF_SECONDS.length - 1)] ?? 30;
      // The last sleep is cut short so the pause never outlasts pause_max_seconds.
      const remaining = maxMs - (now() - pausedAt);
      await sleep(Math.min(seconds * 1000, remaining), options.signal);
    }
  }
}
