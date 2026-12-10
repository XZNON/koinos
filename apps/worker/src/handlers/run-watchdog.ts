import {
  confirmAttemptStop,
  endRun,
  markAttemptUnresolved,
  wallClockElapsedMs,
  type PauseEvent,
  type SupervisorExit,
} from '@koinos/core';
import { enqueue, withTx } from '@koinos/db';
import type { JobHandler } from './index.js';

export interface RunWatchdogDeps {
  /** Stops the run's process when this worker supervises it; resolves with its exit, or null. */
  stop: (runId: string) => Promise<SupervisorExit | null | undefined>;
  /** `KOINOS_RUN_WALL_CLOCK_SECONDS`. */
  wallClockSeconds: number;
}

const LIVE = ['starting', 'running', 'paused_provider'];
/** How often a `stopping` or `unresolved` attempt's confirmation is retried (08 §3). */
export const STOP_RETRY_MS = 30_000;

/**
 * `run.watchdog` (ruling 11 on #7, S7a): enqueued at claim for `claim + wall clock`. A run still live
 * then has used its wall clock only when the paused-provider intervals are excluded (08 §8, ruling 10
 * on #23); otherwise the watchdog reschedules itself for the remainder. A run whose attempt is
 * `stopping` or `unresolved` instead retries the stop confirmation every 30 s: an exit confirms it
 * (`ended(stopped)`), none leaves it `unresolved`. A run that already ended is a no-op.
 */
export function runWatchdogHandler(deps: RunWatchdogDeps): JobHandler {
  return async ({ db, job }) => {
    const payload = job.payload as { runId?: string; n?: number } | null;
    const runId = payload?.runId;
    if (!runId) return;
    const run = await db
      .selectFrom('run')
      .select(['state', 'started_at', 'workspace_id', 'task_id', 'attempt_no'])
      .where('id', '=', runId)
      .executeTakeFirst();
    if (!run || !LIVE.includes(run.state)) return;
    const n = (payload?.n ?? 0) + 1;
    const again = (ms: number): Promise<unknown> =>
      enqueue(db, {
        lane: 'worker',
        kind: 'run.watchdog',
        workspaceId: run.workspace_id,
        payload: { runId, n },
        dedupeKey: `run.watchdog:${runId}:${n}`,
        runAt: new Date(Date.now() + ms),
      });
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
      if (exit) await withTx(db, (tx) => confirmAttemptStop(tx, runId, exit));
      else {
        await withTx(db, (tx) => markAttemptUnresolved(tx, runId));
        await again(STOP_RETRY_MS);
      }
      return;
    }
    const events = await db
      .selectFrom('event')
      .select(['kind', 'created_at'])
      .where('subject_kind', '=', 'run')
      .where('subject_id', '=', runId)
      .where('kind', 'in', ['run.paused_provider', 'run.running'])
      .execute();
    const pauses: PauseEvent[] = events.map((e) => ({
      kind: e.kind as PauseEvent['kind'],
      at: e.created_at,
    }));
    const started = run.started_at ?? new Date();
    const remaining =
      deps.wallClockSeconds * 1000 - wallClockElapsedMs(started, new Date(), pauses);
    if (remaining > 1_000) {
      await again(remaining);
      return;
    }
    // INV-19/20: stop the process first; the run ends from the observed exit. With no exit observed
    // an attempt run goes `unresolved` (token revoked, restart blocked), never restarted under a live
    // process; a reply run has no attempt and just ends.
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
    await again(STOP_RETRY_MS);
  };
}
