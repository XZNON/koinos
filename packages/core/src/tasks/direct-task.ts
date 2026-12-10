import type { DirectTaskInput, DirectTaskOutput, TaskStatus } from '@koinos/contracts';
import type { Db } from '@koinos/db';
import { roomReaders } from '../authz/audience.js';
import { runCommand } from '../commands/receipts.js';
import { KoinosError } from '../errors.js';
import type { RunAuth } from '../runs/token.js';
import { requestAttemptStop } from './attempt-stop.js';
import { lockTask } from './guard.js';
import { restartTaskInTx } from './stop-restart.js';

const LIVE_RUN = ['starting', 'running', 'paused_provider'];

/**
 * 07 `direct_task` for a run token: the room master stops or restarts a task of its room with
 * exactly the effects of `POST /tasks/:id/stop` or `/restart`, the master as actor. Checks (D18):
 * the run is live, not read-only, not a Home run, and not an attempt run of this task; its agent is
 * the task room's master and the person it acts for can read that room (else `not_found`, INV-04);
 * the run's stored control generation is still current (ruling 18 on #35: the room's for a reply
 * run, the task's for an attempt run of another task). It cannot cancel, fail or reassign.
 */
export async function bridgeDirectTask(
  db: Db,
  auth: RunAuth,
  input: DirectTaskInput,
  callId: string | number,
): Promise<DirectTaskOutput> {
  const result = await runCommand<DirectTaskOutput>(
    db,
    {
      principalId: auth.agentPrincipalId,
      commandKey: `run:${auth.runId}:${String(callId)}`,
      routeId: 'mcp direct_task',
      authorize: async () => {},
      body: { ...input },
    },
    async (tx) => {
      const run = await tx
        .selectFrom('run')
        .select([
          'state',
          'token_revoked_at',
          'read_only',
          'task_id',
          'room_id',
          'control_generation',
        ])
        .where('id', '=', auth.runId)
        .forUpdate()
        .executeTakeFirst();
      if (!run || run.token_revoked_at || !LIVE_RUN.includes(run.state)) {
        throw new KoinosError('unauthenticated', 'The run has ended');
      }
      if (run.read_only) throw new KoinosError('forbidden', 'A read-only run cannot direct tasks');
      if (run.task_id === input.task_id) {
        throw new KoinosError('forbidden', 'A task cannot direct its own attempt');
      }
      const target = await tx
        .selectFrom('task')
        .select(['id', 'room_id'])
        .where('id', '=', input.task_id)
        .where('workspace_id', '=', auth.workspaceId)
        .executeTakeFirst();
      if (!target) throw new KoinosError('not_found', 'Not found');
      const runRoom = await tx
        .selectFrom('room')
        .select(['kind', 'control_generation'])
        .where('id', '=', run.room_id)
        .executeTakeFirst();
      if (!runRoom || runRoom.kind === 'home') {
        throw new KoinosError('forbidden', 'A Home run cannot direct tasks');
      }
      const room = await tx
        .selectFrom('room')
        .select('master_agent_id')
        .where('id', '=', target.room_id)
        .executeTakeFirst();
      const readers = (await roomReaders(tx, [target.room_id])).get(target.room_id);
      if (!readers?.has(auth.actingForPrincipalId)) throw new KoinosError('not_found', 'Not found');
      if (room?.master_agent_id !== auth.agentPrincipalId) {
        throw new KoinosError('forbidden', 'Only the room master can direct its tasks');
      }
      const current = run.task_id
        ? (
            await tx
              .selectFrom('task')
              .select('control_generation')
              .where('id', '=', run.task_id)
              .executeTakeFirst()
          )?.control_generation
        : runRoom.control_generation;
      if (run.control_generation !== current) {
        throw new KoinosError('stale_generation', 'The control changed hands during this run');
      }
      const who = { principalId: auth.agentPrincipalId, realPrincipalId: auth.agentPrincipalId };
      let task = await lockTask(tx, auth.workspaceId, input.task_id);
      if (input.action === 'stop') {
        await requestAttemptStop(
          tx,
          auth.workspaceId,
          task.id,
          input.attempt_no ?? task.current_attempt_no,
          who,
        );
      } else {
        await restartTaskInTx(tx, task, who, input.direction);
      }
      task = await lockTask(tx, auth.workspaceId, input.task_id);
      const attempt = await tx
        .selectFrom('attempt')
        .select('state')
        .where('task_id', '=', task.id)
        .where('attempt_no', '=', task.current_attempt_no)
        .executeTakeFirst();
      return {
        status: 200,
        body: {
          task_status: task.status as TaskStatus,
          attempt_no: task.current_attempt_no,
          attempt_state: attempt?.state ?? 'none',
        },
      };
    },
  );
  return result.body;
}
