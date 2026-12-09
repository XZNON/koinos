import type { Tx } from '@koinos/db';

/** Creates a person's Home room and the owner's `direct` membership row. */
export async function createHome(
  tx: Tx,
  input: { workspaceId: string; ownerPrincipalId: string },
): Promise<{ roomId: string }> {
  const room = await tx
    .insertInto('room')
    .values({
      workspace_id: input.workspaceId,
      kind: 'home',
      name: 'Home',
      owner_principal_id: input.ownerPrincipalId,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  await tx
    .insertInto('room_member')
    .values({
      workspace_id: input.workspaceId,
      room_id: room.id,
      principal_id: input.ownerPrincipalId,
      access: 'direct',
      added_by: input.ownerPrincipalId,
    })
    .execute();
  return { roomId: room.id };
}
