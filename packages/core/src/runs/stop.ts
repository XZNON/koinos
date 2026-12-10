import type { RunDto, StopRunBody } from '@koinos/contracts';
import { RunError, RunState } from '@koinos/contracts';
import type { Db, Tx } from '@koinos/db';
import type { Actor } from '../authz/actor.js';
import { runCommand, type CommandOutcome } from '../commands/receipts.js';
import { KoinosError } from '../errors.js';
import { authorizeRoom } from '../places/rooms.js';
import { controllerOf } from '../sends/guards.js';
import { requestAttemptStop } from '../tasks/attempt-stop.js';
import { taskController } from '../tasks/guard.js';
import { endRunInTx } from './end.js';

const LIVE_PROCESS = ['starting', 'running', 'paused_provider'];

async function loadRun(db: Db | Tx, workspaceId: string, runId: string) {
  const run = await db
    .selectFrom('run')
    .selectAll()
    .where('id', '=', runId)
    .where('workspace_id', '=', workspaceId)
    .executeTakeFirst();
  if (!run) throw new KoinosError('not_found', 'Not found');
  return run;
}

/** 06 `POST /runs/:id/stop`: the request's requester, the room controller, the task controller or owner. */
async function assertMayStopRun(db: Db | Tx, actor: Actor, runId: string): Promise<void> {
  const run = await loadRun(db, actor.workspaceId, runId);
  await authorizeRoom(db, actor, run.room_id, 'room.read');
  if ((await controllerOf(db, run.room_id)) === actor.principalId) return;
  if (run.task_id) {
    const task = await db
      .selectFrom('task')
      .selectAll()
      .where('id', '=', run.task_id)
      .executeTakeFirst();
    if (
      task &&
      (taskController(task) === actor.principalId || task.owner_principal_id === actor.principalId)
    ) {
      return;
    }
  }
  if (run.reply_request_id) {
    const requester = await db
      .selectFrom('reply_request as r')
      .innerJoin('message as m', 'm.id', 'r.message_id')
      .select('m.author_principal_id')
      .where('r.id', '=', run.reply_request_id)
      .executeTakeFirst();
    if (requester?.author_principal_id === actor.principalId) return;
  }
  throw new KoinosError('forbidden', 'Only the requester, a controller or the task owner can stop');
}

/**
 * `GET /runs/:id/viewer` `stop`: the rule `POST /runs/:id/stop` enforces, plus `false` once the run has
 * nothing to stop. A run that is missing, in another workspace or unreadable is `not_found` (INV-02, INV-04).
 */
export async function viewerCanStopRun(db: Db, actor: Actor, runId: string): Promise<boolean> {
  const run = await loadRun(db, actor.workspaceId, runId);
  try {
    await assertMayStopRun(db, actor, runId);
  } catch (e) {
    if (e instanceof KoinosError && e.code === 'forbidden') return false;
    throw e;
  }
  return ['queued', ...LIVE_PROCESS].includes(run.state);
}

/**
 * `POST /runs/:id/stop` (06, Q-03). For an attempt run this is the task's stop of that attempt (ruling
 * 15 on #35): the same effect as `POST /tasks/:id/stop`. For a reply run the token is revoked now
 * and the supervisor ends the run `stopped` once the process exited; a queued run has no process and
 * ends `failed(superseded)` at once. A run that already ended changes nothing. 202 with the run.
 */
export function stopRunCommand(
  db: Db,
  actor: Actor,
  runId: string,
  body: StopRunBody,
): Promise<CommandOutcome<RunDto>> {
  return runCommand<RunDto>(
    db,
    {
      principalId: actor.principalId,
      commandKey: body.commandKey,
      routeId: 'POST /runs/:id/stop',
      authorize: (d) => assertMayStopRun(d, actor, runId),
      params: { id: runId },
      body,
    },
    async (tx) => {
      const run = await loadRun(tx, actor.workspaceId, runId);
      const who = { principalId: actor.principalId, realPrincipalId: actor.realPrincipalId };
      if (run.task_id && run.attempt_no !== null) {
        if (['queued', ...LIVE_PROCESS].includes(run.state)) {
          await requestAttemptStop(tx, actor.workspaceId, run.task_id, run.attempt_no, who);
        }
      } else if (run.state === 'queued') {
        await endRunInTx(tx, { runId, outcome: 'failed', error: 'superseded' });
      } else if (LIVE_PROCESS.includes(run.state)) {
        await tx
          .updateTable('run')
          .set({ token_revoked_at: new Date() })
          .where('id', '=', runId)
          .where('token_revoked_at', 'is', null)
          .execute();
      }
      const fresh = await loadRun(tx, actor.workspaceId, runId);
      return {
        status: 202,
        body: {
          id: fresh.id,
          roomId: fresh.room_id,
          agentPrincipalId: fresh.agent_principal_id,
          replyRequestId: fresh.reply_request_id,
          state: RunState.parse(fresh.state),
          error: fresh.error ? RunError.parse(fresh.error) : null,
          readOnly: fresh.read_only,
          createdAt: fresh.created_at.toISOString(),
          endedAt: fresh.ended_at?.toISOString() ?? null,
        },
      };
    },
  );
}
