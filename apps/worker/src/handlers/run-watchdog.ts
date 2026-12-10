import { endRun, pausedMillis } from '@koinos/core';
import { enqueue } from '@koinos/db';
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
    const payload = job.payload as { runId?: string; creditedMs?: number } | null;
    const runId = payload?.runId;
    if (!runId) return;
    const run = await db
      .selectFrom('run')
      .select(['state', 'workspace_id'])
      .where('id', '=', runId)
      .executeTakeFirst();
    if (!run || !LIVE.includes(run.state)) return;
    // Time spent `paused_provider` does not count (08 §5): reschedule by the pause not yet credited.
    const paused = await pausedMillis(db, runId);
    const credited = payload?.creditedMs ?? 0;
    if (paused > credited) {
      await enqueue(db, {
        lane: 'worker',
        kind: 'run.watchdog',
        workspaceId: run.workspace_id,
        payload: { runId, creditedMs: paused },
        dedupeKey: `run.watchdog:${runId}:${paused}`,
        runAt: new Date(Date.now() + (paused - credited)),
      });
      return;
    }
    await endRun(db, { runId, outcome: 'failed', error: 'wall_clock' });
    await deps.stop(runId);
  };
}
