import type { Tx } from '@koinos/db';

/**
 * Locks the tasks that carry an open handoff of the principal, in ID order. Call it before the
 * transaction locks or writes any room row (lock order task, room, Q7): the access-loss hook of
 * `core/handoffs` then finds the tasks already held. Used by member and grant changes.
 */
export async function lockHandoffTasks(
  tx: Tx,
  workspaceId: string,
  principalId: string,
): Promise<void> {
  await tx
    .selectFrom('task')
    .select('id')
    .where('workspace_id', '=', workspaceId)
    .where(
      'id',
      'in',
      tx
        .selectFrom('handoff')
        .select('task_id')
        .where('workspace_id', '=', workspaceId)
        .where('task_id', 'is not', null)
        .where('state', 'in', ['offered', 'active', 'pending_checkpoint'])
        .where((eb) =>
          eb.or([
            eb('from_principal_id', '=', principalId),
            eb('to_principal_id', '=', principalId),
          ]),
        ) as never,
    )
    .orderBy('id')
    .forUpdate()
    .execute();
}
