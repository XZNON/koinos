import { endRun } from '@koinos/core';
import type { JobHandler } from './index.js';

export interface RunWatchdogDeps {
  /** Stops the run's process when this worker supervises it; resolves when it is gone. */
  stop: (runId: string) => Promise<unknown>;
}

const LIVE = ['starting', 'running', 'paused_provider'];

/**
 * `run.watchdog` (ruling 11 on #7): the wall-clock backstop. It is enqueued at claim to run at
 * `claim + KOINOS_RUN_WALL_CLOCK_SECONDS`; a run still live then is stopped and ends
 * `failed(wall_clock)`, with its token revoked in the same transaction (INV-30). S7 extends this
 * to attempts and confirmed stop.
 */
export function runWatchdogHandler(deps: RunWatchdogDeps): JobHandler {
  return async ({ db, job }) => {
    const runId = (job.payload as { runId?: string } | null)?.runId;
    if (!runId) return;
    const run = await db
      .selectFrom('run')
      .select('state')
      .where('id', '=', runId)
      .executeTakeFirst();
    if (!run || !LIVE.includes(run.state)) return;
    await endRun(db, { runId, outcome: 'failed', error: 'wall_clock' });
    await deps.stop(runId);
  };
}
