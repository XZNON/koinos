import {
  confirmAttemptStop,
  endRun,
  markAttemptUnresolved,
  pausedMillis,
  type SupervisorExit,
} from '@koinos/core';
import { enqueue, withTx } from '@koinos/db';
import type { JobHandler } from './index.js';

export interface RunWatchdogDeps {
  /** Stops the run's process when this worker supervises it; resolves with its exit, or null. */
  stop: (runId: string) => Promise<SupervisorExit | null | undefined>;
}

const LIVE = ['starting', 'running', 'paused_provider'];
/** How often a `stopping` or `unresolved` attempt's confirmation is retried (08 §3). */
export const STOP_RETRY_MS = 30_000;

/**
 * `run.watchdog` (ruling 11 on #7, S7a): enqueued at claim for `claim + wall clock`. Time spent
 * `paused_provider` does not count (08 §5, ruling 10 on #23): the watchdog reschedules itself by the
 * pause not yet credited. A run whose attempt is `stopping` or `unresolved` instead retries the stop
 * confirmation every 30 s: an exit confirms it (`ended(stopped)`), none leaves it `unresolved`.
 * At the limit the process is stopped first (INV-19/20); the run ends from the observed exit, and
 * with none an attempt run goes `unresolved`, never restarted under a live process.
 */
export function runWatchdogHandler(deps: RunWatchdogDeps): JobHandler {
  return async ({ db, job }) => {
    const payload = job.payload as { runId?: string; creditedMs?: number; n?: number } | null;
    const runId = payload?.runId;
    if (!runId) return;
    const run = await db
      .selectFrom('run')
      .select(['state', 'workspace_id', 'task_id', 'attempt_no'])
      .where('id', '=', runId)
      .executeTakeFirst();
    if (!run || !LIVE.includes(run.state)) return;
    const attempt =
      run.task_id && run.attempt_no !== null
        ? await db
            .selectFrom('attempt')
            .select('state')
            .where('task_id', '=', run.task_id)
            .where('attempt_no', '=', run.attempt_no)
            .executeTakeFirst()
        : undefined;
    if (attempt?.state === 'stopping' || attempt?.state === 'unresolved') {
      const exit = await deps.stop(runId);
      if (exit) {
        await withTx(db, (tx) => confirmAttemptStop(tx, runId, exit));
        return;
      }
      await withTx(db, (tx) => markAttemptUnresolved(tx, runId));
      const n = (payload?.n ?? 0) + 1;
      await enqueue(db, {
        lane: 'worker',
        kind: 'run.watchdog',
        workspaceId: run.workspace_id,
        payload: { runId, n },
        dedupeKey: `run.watchdog:${runId}:retry:${n}`,
        runAt: new Date(Date.now() + STOP_RETRY_MS),
      });
      return;
    }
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
    const exit = await deps.stop(runId);
    if (exit || !run.task_id) {
      await endRun(db, {
        runId,
        outcome: 'failed',
        error: 'wall_clock',
        ...(exit ? { exit: { code: exit.code, signal: exit.signal } } : {}),
      });
      return;
    }
    await withTx(db, (tx) => markAttemptUnresolved(tx, runId));
    await enqueue(db, {
      lane: 'worker',
      kind: 'run.watchdog',
      workspaceId: run.workspace_id,
      payload: { runId, n: 1 },
      dedupeKey: `run.watchdog:${runId}:retry:1`,
      runAt: new Date(Date.now() + STOP_RETRY_MS),
    });
  };
}
