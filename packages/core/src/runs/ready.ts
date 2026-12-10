import { withTx, type Db } from '@koinos/db';
import { appendEvent } from '../feed/append.js';

/**
 * The bridge's first authenticated request moves a run `starting → running` (08 §3 step 4), with its
 * feed event, in one transaction. Later calls change nothing. Returns true when this call moved it.
 */
export function markRunReady(db: Db, runId: string): Promise<boolean> {
  return withTx(db, async (tx) => {
    const run = await tx
      .updateTable('run')
      .set({ state: 'running' })
      .where('id', '=', runId)
      .where('state', '=', 'starting')
      .where('token_revoked_at', 'is', null)
      .returning(['workspace_id', 'room_id', 'agent_principal_id', 'task_id', 'attempt_no'])
      .executeTakeFirst();
    if (!run) return false;
    if (run.task_id && run.attempt_no !== null) {
      // 05 Attempt: starting to running when the supervisor reports the process up.
      await tx
        .updateTable('attempt')
        .set({ state: 'running' })
        .where('task_id', '=', run.task_id)
        .where('attempt_no', '=', run.attempt_no)
        .where('state', '=', 'starting')
        .execute();
    }
    await appendEvent(tx, {
      workspaceId: run.workspace_id,
      roomId: run.room_id,
      kind: 'run.running',
      subjectKind: 'run',
      subjectId: runId,
      actorPrincipalId: run.agent_principal_id,
      realPrincipalId: run.agent_principal_id,
      payload: { runId },
    });
    return true;
  });
}
