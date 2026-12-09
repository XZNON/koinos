import { JobKind } from '@koinos/contracts';
import { claim, complete, fail, type Db } from '@koinos/db';
import { handlers as defaultHandlers, type JobHandler } from './handlers/index.js';
import { HEARTBEAT_PATH, writeHeartbeat } from './heartbeat.js';

export interface LoopOptions {
  db: Db;
  signal: AbortSignal;
  concurrency?: number;
  /** Time between iterations when idle; must stay under 5 s so the heartbeat is fresh (12 §1). */
  pollMs?: number;
  heartbeatPath?: string;
  handlers?: Partial<Record<JobKind, JobHandler>>;
  onError?: (message: string) => void;
}

/** One iteration: heartbeat, claim from lane `worker`, run each job, then complete or fail it. */
export async function runOnce(options: Omit<LoopOptions, 'signal' | 'pollMs'>): Promise<number> {
  const { db, concurrency = 4, handlers = defaultHandlers } = options;
  await writeHeartbeat(options.heartbeatPath ?? HEARTBEAT_PATH);
  const jobs = await claim(db, 'worker', concurrency);
  await Promise.all(
    jobs.map(async (job) => {
      const kind = JobKind.safeParse(job.kind);
      const handler = kind.success ? handlers[kind.data] : undefined;
      if (!handler) {
        await fail(db, job, `no handler for kind ${job.kind}`);
        return;
      }
      try {
        await handler({ db, job });
        // A false result means the lock expired and another claim owns the job; the late result is dropped.
        await complete(db, job);
      } catch (err) {
        await fail(db, job, err instanceof Error ? err.message : 'handler failed', {
          retryDelaySeconds: 5,
        });
      }
    }),
  );
  return jobs.length;
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve();
    const timer = setTimeout(done, ms);
    function done(): void {
      clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    }
    signal.addEventListener('abort', done, { once: true });
  });
}

/** Runs until `signal` aborts. A busy iteration repeats at once; an idle one waits `pollMs`. */
export async function runLoop(options: LoopOptions): Promise<void> {
  const pollMs = Math.min(options.pollMs ?? 1000, 4000);
  while (!options.signal.aborted) {
    let handled = 0;
    try {
      handled = await runOnce(options);
    } catch (err) {
      options.onError?.(err instanceof Error ? err.message : 'iteration failed');
    }
    if (handled === 0) await sleep(pollMs, options.signal);
  }
}
