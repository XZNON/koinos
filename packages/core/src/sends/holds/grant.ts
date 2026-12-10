import type { GrantClearanceBody, HoldDto } from '@koinos/contracts';
import type { Db, Tx } from '@koinos/db';
import { sql } from 'kysely';
import type { Actor } from '../../authz/actor.js';
import { hasRoomRole } from '../../authz/roles.js';
import { runCommand, type CommandOutcome } from '../../commands/receipts.js';
import { KoinosError } from '../../errors.js';
import { appendEvent } from '../../feed/append.js';
import { authorizeRoom } from '../../places/rooms.js';
import { loadActionRoom } from '../load.js';
import { actionRoomId, lockRoom } from '../locks.js';
import { holdDtos } from './dto.js';

export const GRANT_CLEARANCE_ROUTE_ID = 'POST /holds/:id/grant-clearance';

const notFound = (): KoinosError => new KoinosError('not_found', 'Not found');

async function holdOf(db: Db | Tx, workspaceId: string, holdId: string) {
  const row = await db
    .selectFrom('hold')
    .select(['action_id', 'publication_id', 'kind'])
    .where('id', '=', holdId)
    .where('workspace_id', '=', workspaceId)
    .executeTakeFirst();
  if (!row) throw notFound();
  return row;
}

async function sourceRoomOf(db: Db | Tx, publicationId: string): Promise<string> {
  const row = await db
    .selectFrom('publication')
    .select('source_room_id')
    .where('id', '=', publicationId)
    .executeTakeFirst();
  if (!row) throw notFound();
  return row.source_room_id;
}

/**
 * Grants clearance for the one named hold (ruling 9 on #45): the hold becomes `cleared`
 * (`clearance_granted`) and the publication gets `allow_external = true`, which stops new
 * placements; clearance holds already active on other sends are granted one by one. It never sends.
 *
 * Lock order (04): the action's room and the source room (sorted), the decisions the revision is
 * based on (`FOR SHARE`, like a save), `publication FOR UPDATE`, the action, then the hold. The
 * source room is locked before the publication because the source-room event takes that lock.
 */
export async function grantClearanceTx(
  tx: Tx,
  actor: Actor,
  holdId: string,
): Promise<{ status: number; body: HoldDto }> {
  const found = await holdOf(tx, actor.workspaceId, holdId);
  const roomId = await actionRoomId(tx, found.action_id, actor.workspaceId);
  if (!roomId) throw notFound();
  if (!found.publication_id) throw new KoinosError('conflict', 'This hold cannot be cleared');
  const sourceRoomId = await sourceRoomOf(tx, found.publication_id);
  for (const id of [...new Set([roomId, sourceRoomId])].sort()) await lockRoom(tx, id);
  await sql`SELECT d.id FROM decision d WHERE d.id IN (SELECT r.decision_id FROM decision_revision r WHERE r.id = ANY (SELECT unnest(based_on_decision_revision_ids) FROM artifact_revision WHERE id = (SELECT artifact_revision_id FROM action WHERE id = ${found.action_id}))) ORDER BY d.id FOR SHARE`.execute(
    tx,
  );
  const publication = await tx
    .selectFrom('publication')
    .select(['id', 'source_room_id'])
    .where('id', '=', found.publication_id)
    .forUpdate()
    .executeTakeFirstOrThrow();
  const action = await tx
    .selectFrom('action')
    .selectAll()
    .where('id', '=', found.action_id)
    .forUpdate()
    .executeTakeFirstOrThrow();
  const hold = await tx
    .selectFrom('hold')
    .selectAll()
    .where('id', '=', holdId)
    .forUpdate()
    .executeTakeFirstOrThrow();
  if (
    !(await hasRoomRole(
      tx,
      actor.workspaceId,
      publication.source_room_id,
      actor.principalId,
      'disclosure_owner',
    ))
  ) {
    throw new KoinosError(
      'forbidden',
      "Only the source room's disclosure owner can grant clearance",
    );
  }
  if (hold.kind !== 'clearance' || hold.state !== 'active' || action.state !== 'proposed') {
    throw new KoinosError('conflict', 'This hold cannot be cleared');
  }
  await tx
    .updateTable('hold')
    .set({
      state: 'cleared',
      clear_mode: 'clearance_granted',
      cleared_by: actor.principalId,
      cleared_at: sql`now()`,
    })
    .where('id', '=', holdId)
    .execute();
  await tx
    .updateTable('publication')
    .set({ allow_external: true })
    .where('id', '=', publication.id)
    .execute();
  await appendEvent(tx, {
    workspaceId: actor.workspaceId,
    roomId: action.room_id,
    kind: 'hold.cleared',
    subjectKind: 'hold',
    subjectId: holdId,
    actorPrincipalId: actor.principalId,
    realPrincipalId: actor.realPrincipalId,
    payload: { actionId: action.id, mode: 'clearance_granted' },
  });
  await appendEvent(tx, {
    workspaceId: actor.workspaceId,
    roomId: publication.source_room_id,
    kind: 'publication.clearance_granted',
    subjectKind: 'publication',
    subjectId: publication.id,
    actorPrincipalId: actor.principalId,
    realPrincipalId: actor.realPrincipalId,
    payload: { publicationId: publication.id, holdId },
  });
  const row = await tx
    .selectFrom('hold')
    .selectAll()
    .where('id', '=', holdId)
    .executeTakeFirstOrThrow();
  const [dto] = await holdDtos(
    tx,
    actor,
    [row],
    new Map([[action.id, { roomId: action.room_id, proposed: action.state === 'proposed' }]]),
  );
  if (!dto) throw new KoinosError('internal', 'Hold was not stored');
  return { status: 200, body: dto };
}

/**
 * `POST /holds/:id/grant-clearance`. Order 404 → 403 → receipt → 409: the actor must read the
 * action's room (404) and be `disclosure_owner` of the publication's source room (403).
 */
export function grantClearanceCommand(
  db: Db,
  actor: Actor,
  holdId: string,
  body: GrantClearanceBody,
): Promise<CommandOutcome<HoldDto>> {
  return runCommand<HoldDto>(
    db,
    {
      principalId: actor.principalId,
      commandKey: body.commandKey,
      routeId: GRANT_CLEARANCE_ROUTE_ID,
      authorize: async (d) => {
        const hold = await holdOf(d, actor.workspaceId, holdId);
        const roomId = await loadActionRoom(d, actor, hold.action_id);
        await authorizeRoom(d, actor, roomId, 'room.read');
        // A hold with no publication is not a clearance hold: the transaction answers 409.
        if (!hold.publication_id) return;
        const source = await sourceRoomOf(d, hold.publication_id);
        if (
          !(await hasRoomRole(d, actor.workspaceId, source, actor.principalId, 'disclosure_owner'))
        ) {
          throw new KoinosError(
            'forbidden',
            "Only the source room's disclosure owner can grant clearance",
          );
        }
      },
      params: { id: holdId },
      body,
    },
    (tx) => grantClearanceTx(tx, actor, holdId),
  );
}
