import type { PublicationDto, RequestReleaseBody } from '@koinos/contracts';
import type { Db, Tx } from '@koinos/db';
import type { Actor } from '../authz/actor.js';
import { roomRoleHolders } from '../authz/roles.js';
import { runCommand, type CommandOutcome } from '../commands/receipts.js';
import { KoinosError } from '../errors.js';
import { appendEvent } from '../feed/append.js';
import { writeNotification } from '../notifications/write.js';
import { authorizeRoom } from '../places/rooms.js';
import { lockRoom } from '../sends/locks.js';
import { getPublicationDto } from './read.js';

export const REQUEST_RELEASE_ROUTE_ID = 'POST /rooms/:id/publications';

const notFound = (): KoinosError => new KoinosError('not_found', 'Not found');

export interface PendingPublicationInput {
  workspaceId: string;
  sourceRoomId: string;
  audienceRoomId: string;
  taskId?: string | null;
  body: string;
  /** Decision revisions the answer cites (Q-02). */
  cited: readonly string[];
  /** Who the creation is attributed to; the system principal for an agent's answer. */
  by: { actorPrincipalId: string; realPrincipalId: string };
}

/**
 * Inserts a `pending` publication (05): the source room's event only, and a P1 to each of its
 * `disclosure_owner`s. Nothing is written to the audience room (INV-05, V1-38). Nothing is released
 * automatically, whatever the citations. S10b's `report` for an `ask` calls this too.
 */
export async function insertPendingPublication(
  tx: Tx,
  input: PendingPublicationInput,
): Promise<string> {
  await lockRoom(tx, input.sourceRoomId);
  const row = await tx
    .insertInto('publication')
    .values({
      workspace_id: input.workspaceId,
      source_room_id: input.sourceRoomId,
      audience_room_id: input.audienceRoomId,
      task_id: input.taskId ?? null,
      body: input.body,
      cited_decision_revision_ids: [...new Set(input.cited)],
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  await appendEvent(tx, {
    workspaceId: input.workspaceId,
    roomId: input.sourceRoomId,
    kind: 'publication.created',
    subjectKind: 'publication',
    subjectId: row.id,
    actorPrincipalId: input.by.actorPrincipalId,
    realPrincipalId: input.by.realPrincipalId,
    payload: { publicationId: row.id, state: 'pending' },
  });
  for (const owner of await roomRoleHolders(
    tx,
    input.workspaceId,
    input.sourceRoomId,
    'disclosure_owner',
  )) {
    await writeNotification(tx, {
      workspaceId: input.workspaceId,
      principalId: owner,
      priority: 1,
      kind: 'publication.pending',
      roomId: input.sourceRoomId,
      subjectKind: 'publication',
      subjectId: row.id,
      dedupeKey: `publication:${row.id}:pending`,
    });
  }
  return row.id;
}

/** Whether the actor holds a `direct` row in the room (a House grant alone is not enough). */
async function isDirectMember(db: Db | Tx, actor: Actor, roomId: string): Promise<boolean> {
  const row = await db
    .selectFrom('room_member')
    .select('principal_id')
    .where('room_id', '=', roomId)
    .where('principal_id', '=', actor.principalId)
    .where('access', '=', 'direct')
    .executeTakeFirst();
  return row !== undefined;
}

/**
 * Declared cites must be approved or superseded revisions the source room may read: its own
 * decisions, or house-scope decisions of its House (#37 ruling 4). Anything else is `not_found`.
 */
export async function assertCitesReadable(
  tx: Tx,
  workspaceId: string,
  sourceRoomId: string,
  ids: readonly string[],
): Promise<void> {
  if (ids.length === 0) return;
  const unique = [...new Set(ids)];
  const source = await tx
    .selectFrom('room')
    .select('house_id')
    .where('id', '=', sourceRoomId)
    .executeTakeFirstOrThrow();
  const rows = await tx
    .selectFrom('decision_revision as r')
    .innerJoin('decision as d', 'd.id', 'r.decision_id')
    .innerJoin('room as dr', 'dr.id', 'd.room_id')
    .select(['r.id', 'r.status', 'd.room_id', 'd.release_scope', 'dr.house_id'])
    .where('d.workspace_id', '=', workspaceId)
    .where('r.id', 'in', unique)
    .execute();
  for (const id of unique) {
    const r = rows.find((x) => x.id === id);
    const readable =
      r &&
      (r.status === 'approved' || r.status === 'superseded') &&
      (r.room_id === sourceRoomId ||
        (r.release_scope === 'house' &&
          source.house_id !== null &&
          r.house_id === source.house_id));
    if (!readable) throw notFound();
  }
}

/** `request_release` (05): the transaction body of `POST /rooms/:id/publications`. */
export async function requestReleaseTx(
  tx: Tx,
  actor: Actor,
  sourceRoomId: string,
  body: Pick<RequestReleaseBody, 'audienceRoomId' | 'body' | 'taskId' | 'citedDecisionRevisionIds'>,
): Promise<PublicationDto> {
  const audience = await tx
    .selectFrom('room')
    .select(['id', 'kind'])
    .where('id', '=', body.audienceRoomId)
    .where('workspace_id', '=', actor.workspaceId)
    .executeTakeFirst();
  if (!audience) throw notFound();
  if (audience.kind === 'home' || audience.id === sourceRoomId) {
    throw new KoinosError('validation_failed', 'Choose another room to release to');
  }
  if (body.taskId) {
    const task = await tx
      .selectFrom('task')
      .select(['kind', 'room_id', 'requested_in_room_id'])
      .where('id', '=', body.taskId)
      .where('workspace_id', '=', actor.workspaceId)
      .executeTakeFirst();
    if (
      !task ||
      task.kind !== 'ask' ||
      task.room_id !== sourceRoomId ||
      task.requested_in_room_id !== body.audienceRoomId
    ) {
      throw notFound();
    }
  }
  await assertCitesReadable(tx, actor.workspaceId, sourceRoomId, body.citedDecisionRevisionIds);
  const id = await insertPendingPublication(tx, {
    workspaceId: actor.workspaceId,
    sourceRoomId,
    audienceRoomId: body.audienceRoomId,
    taskId: body.taskId ?? null,
    body: body.body,
    cited: body.citedDecisionRevisionIds,
    by: {
      actorPrincipalId: actor.principalId,
      realPrincipalId: actor.realPrincipalId,
    },
  });
  return getPublicationDto(tx, actor, id);
}

/**
 * `POST /rooms/:id/publications`: any `direct` member of the source room may ask for a release
 * (ruling 10 on #45); it stays `pending` until the disclosure owner releases it. 404 (cannot read
 * the room) then 403 (not a `direct` member) before the receipt.
 */
export function requestReleaseCommand(
  db: Db,
  actor: Actor,
  roomId: string,
  body: RequestReleaseBody,
): Promise<CommandOutcome<PublicationDto>> {
  return runCommand<PublicationDto>(
    db,
    {
      principalId: actor.principalId,
      commandKey: body.commandKey,
      routeId: REQUEST_RELEASE_ROUTE_ID,
      authorize: async (d) => {
        await authorizeRoom(d, actor, roomId, 'room.read');
        if (!(await isDirectMember(d, actor, roomId))) {
          throw new KoinosError('forbidden', 'Only a member of the room can request a release');
        }
      },
      params: { id: roomId },
      body,
    },
    async (tx) => ({ status: 201, body: await requestReleaseTx(tx, actor, roomId, body) }),
  );
}
