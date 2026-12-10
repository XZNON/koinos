import type { ConnectorRegistry } from '@koinos/core';
import { claim, complete, fail, type Db, type JobRow } from '@koinos/db';
import type { TokenCache } from '../forge/token-cache.js';

export interface JobDeps {
  db: Db;
  registry: ConnectorRegistry;
  cache: TokenCache;
}

export type JobHandler = (job: JobRow, deps: JobDeps) => Promise<void>;

export interface JobLoop {
  /** Claims and runs the due jobs once; returns how many ran. Exposed for tests. */
  tick(): Promise<number>;
  stop(): Promise<void>;
}

/** Seconds before a failed job runs again: `10 s x 2^attempts` (08 §8), `attempts` counting this run. */
export const retryDelaySeconds = (attempts: number): number => 10 * 2 ** Math.max(0, attempts - 1);

/**
 * The `web` job lane (08 §8): polls `claim(db, 'web', n)`, runs each job by kind, and completes it
 * or fails it with backoff. A job whose kind has no handler fails and ends `dead`; a handler throw
 * is retried up to `max_attempts` (5). Stops without starting new work once `stop()` is called.
 */
export function startJobLoop(options: {
  deps: JobDeps;
  handlers: Readonly<Record<string, JobHandler>>;
  intervalMs?: number;
  batch?: number;
  onError?: (err: unknown) => void;
}): JobLoop {
  const { deps, handlers } = options;
  let stopped = false;
  let running: Promise<number> = Promise.resolve(0);

  const tick = async (): Promise<number> => {
    const jobs = await claim(deps.db, 'web', options.batch ?? 10);
    for (const job of jobs) {
      const handler = handlers[job.kind];
      try {
        if (!handler) throw new Error(`no handler for ${job.kind}`);
        await handler(job, deps);
        await complete(deps.db, job);
      } catch (err) {
        await fail(deps.db, job, err instanceof Error ? err.message : 'job failed', {
          retryDelaySeconds: retryDelaySeconds(job.attempts),
        });
        options.onError?.(err);
      }
    }
    return jobs.length;
  };

  const timer = setInterval(() => {
    if (stopped) return;
    running = running
      .then(() => tick())
      .catch((err: unknown) => {
        options.onError?.(err);
        return 0;
      });
  }, options.intervalMs ?? 2000);

  return {
    tick,
    async stop() {
      stopped = true;
      clearInterval(timer);
      await running;
    },
  };
}
