import type { Db, Tx } from '@koinos/db';
import type { Actor } from '../authz/actor.js';
import type { TaskRow } from './guard.js';

/**
 * Whether the task's assignee is an `external_agent` that acts for `actor` (D23). The person may
 * decline an offer to their agent (S11c); the same rule decides the viewer flag and the command.
 */
export async function actsForAssignee(
  db: Db | Tx,
  actor: Actor,
  task: Pick<TaskRow, 'assignee_principal_id' | 'workspace_id'>,
): Promise<boolean> {
  if (!task.assignee_principal_id || actor.kind !== 'user') return false;
  const agent = await db
    .selectFrom('principal')
    .select(['kind', 'acts_for_principal_id'])
    .where('id', '=', task.assignee_principal_id)
    .where('workspace_id', '=', task.workspace_id)
    .executeTakeFirst();
  return agent?.kind === 'external_agent' && agent.acts_for_principal_id === actor.principalId;
}
