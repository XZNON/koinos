import type { CheckpointInput, CheckpointOutput } from '@koinos/contracts';
import type { Db } from '@koinos/db';
import { runCommand } from '../commands/receipts.js';
import { KoinosError } from '../errors.js';
import { appendEvent } from '../feed/append.js';
import type { RunAuth } from '../runs/token.js';
import { lockTask } from './guard.js';

/**
 * 07 `checkpoint` for a run token (INV-18, INV-24): fenced in the same transaction as the write
 * (`attempt_no = task.current_attempt_no`, attempt `running`, task `active`), merged into the
 * attempt's checkpoint (top-level keys replace; `notes` stays when omitted, ruling 12 on #35), with
 * an `attempt.checkpoint_saved` event. Idempotent on the JSON-RPC request ID.
 */
export async function bridgeCheckpoint(
  db: Db,
  auth: RunAuth,
  input: CheckpointInput,
  callId: string | number,
): Promise<CheckpointOutput> {
  const result = await runCommand<CheckpointOutput>(
    db,
    {
      principalId: auth.agentPrincipalId,
      commandKey: `run:${auth.runId}:${String(callId)}`,
      routeId: 'mcp checkpoint',
      authorize: async () => {},
      body: input,
    },
    async (tx) => {
      const run = await tx
        .selectFrom('run')
        .select(['task_id', 'attempt_no', 'read_only', 'state', 'token_revoked_at'])
        .where('id', '=', auth.runId)
        .forUpdate()
        .executeTakeFirst();
      if (!run || run.token_revoked_at)
        throw new KoinosError('unauthenticated', 'The run has ended');
      if (!run.task_id || run.attempt_no === null || run.read_only) {
        throw new KoinosError('forbidden', 'Only an attempt run can save a checkpoint');
      }
      const task = await lockTask(tx, auth.workspaceId, run.task_id);
      const attempt = await tx
        .selectFrom('attempt')
        .select(['state', 'checkpoint'])
        .where('task_id', '=', task.id)
        .where('attempt_no', '=', run.attempt_no)
        .forUpdate()
        .executeTakeFirst();
      if (
        !attempt ||
        attempt.state !== 'running' ||
        run.attempt_no !== task.current_attempt_no ||
        task.status !== 'active'
      ) {
        throw new KoinosError('fenced', 'This attempt is no longer the current one');
      }
      const merged = { ...(attempt.checkpoint as Record<string, unknown>), ...input };
      await tx
        .updateTable('attempt')
        .set({ checkpoint: JSON.stringify(merged) })
        .where('task_id', '=', task.id)
        .where('attempt_no', '=', run.attempt_no)
        .execute();
      const savedAt = new Date().toISOString();
      await appendEvent(tx, {
        workspaceId: task.workspace_id,
        roomId: task.room_id,
        kind: 'attempt.checkpoint_saved',
        subjectKind: 'attempt',
        subjectId: task.id,
        actorPrincipalId: auth.agentPrincipalId,
        realPrincipalId: auth.agentPrincipalId,
        payload: { taskId: task.id, attemptNo: run.attempt_no, nextStep: input.next_step },
      });
      return { status: 200, body: { saved_at: savedAt } };
    },
  );
  return result.body;
}
