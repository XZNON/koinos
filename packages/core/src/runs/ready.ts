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
      .returning(['workspace_id', 'room_id', 'agent_principal_id'])
      .executeTakeFirst();
    if (!run) return false;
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
