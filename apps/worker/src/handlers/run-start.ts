import {
  claimRun,
  confirmAttemptStop,
  endRun,
  type Supervisor,
  type SupervisorExit,
} from '@koinos/core';
import type { RunError } from '@koinos/contracts';
import { withTx, type Db } from '@koinos/db';
import type { JobHandler } from './index.js';
import type { Slots } from '../supervisor/slots.js';
import { taskPrompt, triggerPrompt } from '../supervisor/trigger-prompt.js';

export interface RunStartDeps {
  supervisor: Supervisor;
  slots: Slots;
  wallClockSeconds: number;
  /** Compile budget of a model route (`context_tokens`); undefined uses the default. */
  contextTokens: (route: string) => number | undefined;
  /** Route of the run's agent definition. */
  routeOf: (db: Db, runId: string) => Promise<string>;
  log?: (line: string, fields: Record<string, unknown>) => void;
  /** Delay before a job that found no free slot is tried again; default 2 s. */
  deferMs?: number;
  /** Runs supervised in the background; tests await these. */
  inflight: Set<Promise<void>>;
}

/** How the supervisor's result ends the run (08 §3 step 6). */
export function outcomeOf(exit: SupervisorExit): {
  outcome: 'completed' | 'failed';
  error?: RunError;
} | null {
  if (exit.reason === 'revoked') return null; // already ended by whoever revoked the token
  if (exit.reason === 'start_timeout') return { outcome: 'failed', error: 'start_timeout' };
  if (exit.reason === 'wall_clock') return { outcome: 'failed', error: 'wall_clock' };
  if (exit.code === 0) return { outcome: 'completed' };
  return { outcome: 'failed', error: 'nonzero_exit' };
}

/**
 * `run.start`: claims the run (token, context, manifest), then hands it to the supervisor in the
 * background and returns, so the loop keeps claiming and the watchdog can run. The job completes in
 * the claim transaction. With no free slot the job goes back to the queue without using an attempt.
 */
export function runStartHandler(deps: RunStartDeps): JobHandler {
  return async ({ db, job }) => {
    const payload = job.payload as { runId?: string } | null;
    const runId = payload?.runId;
    if (!runId) throw new Error('run.start payload has no runId');
    if (!deps.slots.reserve()) {
      await db
        .updateTable('job')
        .set({
          state: 'queued',
          attempts: Math.max(0, job.attempts - 1),
          locked_until: null,
          run_at: new Date(Date.now() + (deps.deferMs ?? 2_000)),
        })
        .where('id', '=', job.id)
        .where('state', '=', 'claimed')
        .execute();
      return;
    }
    let claimed: Awaited<ReturnType<typeof claimRun>>;
    try {
      const route = await deps.routeOf(db, runId);
      const budget = deps.contextTokens(route);
      claimed = await claimRun(db, runId, {
        wallClockSeconds: deps.wallClockSeconds,
        job,
        ...(budget ? { tokenBudget: budget } : {}),
      });
    } catch (err) {
      deps.slots.cancelReservation();
      throw err;
    }
    if (claimed.status !== 'claimed') {
      deps.slots.cancelReservation();
      return;
    }
    const trigger = await db
      .selectFrom('run as r')
      .innerJoin('reply_request as q', 'q.id', 'r.reply_request_id')
      .innerJoin('message as m', 'm.id', 'q.message_id')
      .select('m.body')
      .where('r.id', '=', runId)
      .executeTakeFirst();
    const attempt = await db
      .selectFrom('run as r')
      .innerJoin('task as t', 't.id', 'r.task_id')
      .select('t.title')
      .where('r.id', '=', runId)
      .executeTakeFirst();
    const prompt = attempt ? taskPrompt(attempt.title) : triggerPrompt(trigger?.body ?? '');
    const task = (async () => {
      try {
        const exit = await deps.supervisor.run({
          runId,
          token: claimed.token,
          context: claimed.context,
          modelRoute: claimed.modelRoute,
          triggerPrompt: prompt,
        });
        // A person's stop (05 Attempt, Q-03): the exit of a stopping attempt's process confirms it.
        if (exit.reason === 'revoked' || exit.reason === 'stopped') {
          const stopping = await db
            .selectFrom('run as r')
            .innerJoin('attempt as a', (j) =>
              j.onRef('a.task_id', '=', 'r.task_id').onRef('a.attempt_no', '=', 'r.attempt_no'),
            )
            .select(['a.state', 'a.outcome'])
            .where('r.id', '=', runId)
            .executeTakeFirst();
          if (stopping?.state === 'stopping' || stopping?.state === 'unresolved') {
            await withTx(db, (tx) => confirmAttemptStop(tx, runId, exit));
            return;
          }
          // The attempt already ended (its end revoked the token but left this run live): the exit
          // ends the run, `stopped` when the attempt ended `stopped`, else by the process exit
          // (INV-30). `endRun` locks run, task, room in order and leaves the attempt as it is.
          if (stopping?.state === 'ended') {
            const by =
              stopping.outcome === 'stopped'
                ? ({ outcome: 'stopped' } as const)
                : outcomeOf({ code: exit.code, signal: exit.signal });
            if (by) {
              await endRun(db, {
                runId,
                outcome: by.outcome,
                ...('error' in by && by.error ? { error: by.error } : {}),
                exit: { code: exit.code, signal: exit.signal },
                ...(exit.tail ? { lateTail: exit.tail } : {}),
              });
            }
            return;
          }
        }
        // A reply run (no attempt) stopped by a person (`POST /runs/:id/stop` revokes its token): the
        // exit ends it `stopped`. An attempt run's revoked token is its attempt's business above (a
        // kill switch leaves the attempt as it is, ruling 17 on #35).
        if (exit.reason === 'revoked' || exit.reason === 'stopped') {
          const reply = await db
            .selectFrom('run')
            .select('task_id')
            .where('id', '=', runId)
            .executeTakeFirst();
          if (reply && reply.task_id === null) {
            await endRun(db, {
              runId,
              outcome: 'stopped',
              exit: { code: exit.code, signal: exit.signal },
            });
            return;
          }
        }
        const ending = outcomeOf(exit);
        if (ending) {
          await endRun(db, {
            runId,
            outcome: ending.outcome,
            ...(ending.error ? { error: ending.error } : {}),
            exit: { code: exit.code, signal: exit.signal },
            ...(exit.tail ? { lateTail: exit.tail } : {}),
          });
        }
      } catch (err) {
        deps.log?.('run supervision failed', {
          runId,
          error: err instanceof Error ? err.name : 'error',
        });
        await endRun(db, { runId, outcome: 'failed', error: 'nonzero_exit' });
      }
    })();
    deps.inflight.add(task);
    void task.finally(() => deps.inflight.delete(task));
  };
}
