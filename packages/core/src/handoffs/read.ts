import type { HandoffDto } from '@koinos/contracts';
import type { Db, Tx } from '@koinos/db';
import type { Actor } from '../authz/actor.js';
import { toHandoffDto, toHandoffDtos } from './dto.js';
import { OPEN_STATES } from './rules.js';
import { loadPartyHandoff } from './shared.js';

/** `GET /handoffs`: the actor's open handoffs, to or from them (Q16: `mine` is implied). */
export async function listHandoffs(db: Db | Tx, actor: Actor): Promise<HandoffDto[]> {
  const rows = await db
    .selectFrom('handoff')
    .selectAll()
    .where('workspace_id', '=', actor.workspaceId)
    .where('state', 'in', [...OPEN_STATES])
    .where((eb) =>
      eb.or([
        eb('from_principal_id', '=', actor.principalId),
        eb('to_principal_id', '=', actor.principalId),
      ]),
    )
    .orderBy('created_at')
    .orderBy('id')
    .execute();
  return toHandoffDtos(db, rows, actor.principalId);
}

/** `GET /handoffs/:id`: visible to the grantor and the recipient only, else 404 (INV-02). */
export async function getHandoff(db: Db, actor: Actor, handoffId: string): Promise<HandoffDto> {
  return toHandoffDto(db, await loadPartyHandoff(db, actor, handoffId), actor.principalId);
}

/** The open handoff of a room or a task, for the room and task DTOs. */
export async function openHandoffFor(
  db: Db | Tx,
  target: { roomId: string } | { taskId: string },
  viewerId?: string,
): Promise<HandoffDto | undefined> {
  const q = db
    .selectFrom('handoff')
    .selectAll()
    .where('state', 'in', [...OPEN_STATES]);
  const row = await (
    'taskId' in target
      ? q.where('task_id', '=', target.taskId)
      : q.where('room_id', '=', target.roomId)
  ).executeTakeFirst();
  return row ? toHandoffDto(db, row, viewerId) : undefined;
}
