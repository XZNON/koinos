import {
  PublicationState,
  type PublicationCommandBody,
  type PublicationDto,
  type ReleaseBody,
} from '@koinos/contracts';
import type { Db, Tx } from '@koinos/db';
import { sql } from 'kysely';
import type { Actor } from '../authz/actor.js';
import { hasRoomRole, systemPrincipalId } from '../authz/roles.js';
import { runCommand, type CommandOutcome } from '../commands/receipts.js';
import { KoinosError } from '../errors.js';
import { appendEvent } from '../feed/append.js';
import { authorizeRoom } from '../places/rooms.js';
import { lockAsker, onPublicationDecided } from './asker-wake.js';
import { lockForPublication } from './locks.js';
import { getPublicationDto, type PublicationRow } from './read.js';
import { nextPublicationState, releaseVerdict } from './rules.js';

export const RELEASE_ROUTE_ID = 'POST /publications/:id/release';
export const REJECT_ROUTE_ID = 'POST /publications/:id/reject';
export const WITHDRAW_ROUTE_ID = 'POST /publications/:id/withdraw';

const conflict = (reason: string, message: string): KoinosError =>
  new KoinosError('conflict', message, { reason });

/** 404 (cannot read the source room) then 403 (not its `disclosure_owner`), before the receipt. */
async function authorizeOwner(db: Db, actor: Actor, publicationId: string): Promise<void> {
  const row = await db
    .selectFrom('publication')
    .select('source_room_id')
    .where('id', '=', publicationId)
    .where('workspace_id', '=', actor.workspaceId)
    .executeTakeFirst();
  if (!row) throw new KoinosError('not_found', 'Not found');
  await authorizeRoom(db, actor, row.source_room_id, 'room.read');
  if (
    !(await hasRoomRole(
      db,
      actor.workspaceId,
      row.source_room_id,
      actor.principalId,
      'disclosure_owner',
    ))
  ) {
    throw new KoinosError(
      'forbidden',
      "Only the source room's disclosure owner can decide a release",
    );
  }
}

const isOwner = (tx: Tx, actor: Actor, pub: PublicationRow): Promise<boolean> =>
  hasRoomRole(tx, actor.workspaceId, pub.source_room_id, actor.principalId, 'disclosure_owner');

async function event(
  tx: Tx,
  actor: Actor,
  pub: PublicationRow,
  roomId: string,
  kind: 'publication.released' | 'publication.rejected' | 'publication.withdrawn',
  state: string,
): Promise<void> {
  await appendEvent(tx, {
    workspaceId: actor.workspaceId,
    roomId,
    kind,
    subjectKind: 'publication',
    subjectId: pub.id,
    actorPrincipalId: actor.principalId,
    realPrincipalId: actor.realPrincipalId,
    payload: { publicationId: pub.id, state },
  });
}

const bothRooms = (pub: PublicationRow): string[] => [
  ...new Set([pub.source_room_id, pub.audience_room_id]),
];

/**
 * Releases the exact pending body into the audience room (05). Lock order: source and audience
 * rooms (sorted), cited decisions `FOR SHARE`, the publication `FOR UPDATE`; every guard is read
 * after the locks. A cited revision that is no longer the head is `conflict` with reason
 * `source_updated` (ruling 5): a known-outdated answer is never posted. The message is written by
 * the system principal with `publication_id` set; any earlier `source_updated` publication of the
 * same task becomes `superseded`.
 */
export async function releaseTx(
  tx: Tx,
  actor: Actor,
  publicationId: string,
  body: Pick<ReleaseBody, 'body'>,
): Promise<PublicationDto> {
  await lockAsker(tx, actor.workspaceId, publicationId);
  const pub = await lockForPublication(tx, actor.workspaceId, publicationId, { decisions: true });
  const outdated =
    pub.cited_decision_revision_ids.length > 0
      ? await tx
          .selectFrom('decision_revision')
          .select('id')
          .where('id', 'in', pub.cited_decision_revision_ids)
          .where('status', '<>', 'approved')
          .executeTakeFirst()
      : undefined;
  const verdict = releaseVerdict({
    state: PublicationState.parse(pub.state),
    isOwner: await isOwner(tx, actor, pub),
    pendingBody: pub.body,
    submittedBody: body.body,
    sourceChanged: outdated !== undefined,
  });
  if (verdict === 'forbidden') {
    throw new KoinosError('forbidden', "Only the source room's disclosure owner can release");
  }
  if (verdict === 'not_pending') throw conflict('not_pending', 'This answer is already decided');
  if (verdict === 'body_mismatch') {
    throw conflict('body_mismatch', 'The text differs from the pending answer');
  }
  if (verdict === 'source_updated') {
    throw conflict('source_updated', 'A decision this answer cites has changed');
  }
  const system = await systemPrincipalId(tx, actor.workspaceId);
  await tx
    .updateTable('publication')
    .set({ state: 'released', released_by: actor.principalId, released_at: sql`now()` })
    .where('id', '=', pub.id)
    .execute();
  // Ruling 6 on #45: an answer to a reply-request asker is a reply in the original message's thread;
  // for a task asker it is a top-level message.
  const thread = pub.task_id
    ? await tx
        .selectFrom('task as a')
        .innerJoin('reply_request as q', 'q.id', 'a.asked_from_reply_request_id')
        .select('q.message_id')
        .where('a.id', '=', pub.task_id)
        .executeTakeFirst()
    : undefined;
  const threadRoot = thread
    ? await tx
        .selectFrom('message')
        .select(['id', 'thread_root_id'])
        .where('id', '=', thread.message_id)
        .executeTakeFirst()
    : undefined;
  const messageId = crypto.randomUUID();
  const posted = await appendEvent(tx, {
    workspaceId: actor.workspaceId,
    roomId: pub.audience_room_id,
    kind: 'message.created',
    subjectKind: 'message',
    subjectId: messageId,
    actorPrincipalId: system,
    realPrincipalId: system,
    payload: { messageId, publicationId: pub.id },
  });
  await tx
    .insertInto('message')
    .values({
      id: messageId,
      workspace_id: actor.workspaceId,
      room_id: pub.audience_room_id,
      seq: posted.seq,
      author_principal_id: system,
      real_principal_id: system,
      body: pub.body,
      addressed_ids: [],
      publication_id: pub.id,
      ...(threadRoot
        ? { reply_to_id: threadRoot.id, thread_root_id: threadRoot.thread_root_id ?? threadRoot.id }
        : {}),
    })
    .execute();
  for (const roomId of bothRooms(pub)) {
    await event(tx, actor, pub, roomId, 'publication.released', 'released');
  }
  if (pub.task_id) {
    const earlier = await tx
      .selectFrom('publication')
      .select('id')
      .where('task_id', '=', pub.task_id)
      .where('state', '=', 'source_updated')
      .where('id', '<>', pub.id)
      .orderBy('id')
      .forUpdate()
      .execute();
    for (const old of earlier) {
      await tx
        .updateTable('publication')
        .set({ state: 'superseded', superseded_by: pub.id })
        .where('id', '=', old.id)
        .execute();
      for (const roomId of bothRooms(pub)) {
        await appendEvent(tx, {
          workspaceId: actor.workspaceId,
          roomId,
          kind: 'publication.superseded',
          subjectKind: 'publication',
          subjectId: old.id,
          actorPrincipalId: actor.principalId,
          realPrincipalId: actor.realPrincipalId,
          payload: { publicationId: old.id, state: 'superseded', supersededBy: pub.id },
        });
      }
    }
  }
  await onPublicationDecided(
    tx,
    {
      id: pub.id,
      workspaceId: actor.workspaceId,
      sourceRoomId: pub.source_room_id,
      audienceRoomId: pub.audience_room_id,
      taskId: pub.task_id,
    },
    'released',
  );
  return getPublicationDto(tx, actor, pub.id);
}

/** Rejects a pending answer (05): the source room's event only; the asker is woken (R4). */
export async function rejectTx(
  tx: Tx,
  actor: Actor,
  publicationId: string,
): Promise<PublicationDto> {
  await lockAsker(tx, actor.workspaceId, publicationId);
  const pub = await lockForPublication(tx, actor.workspaceId, publicationId, { decisions: false });
  if (!(await isOwner(tx, actor, pub))) {
    throw new KoinosError('forbidden', "Only the source room's disclosure owner can reject");
  }
  if (nextPublicationState(PublicationState.parse(pub.state), 'reject') === null) {
    throw conflict('not_pending', 'This answer is already decided');
  }
  await tx.updateTable('publication').set({ state: 'rejected' }).where('id', '=', pub.id).execute();
  await event(tx, actor, pub, pub.source_room_id, 'publication.rejected', 'rejected');
  await onPublicationDecided(
    tx,
    {
      id: pub.id,
      workspaceId: actor.workspaceId,
      sourceRoomId: pub.source_room_id,
      audienceRoomId: pub.audience_room_id,
      taskId: pub.task_id,
    },
    'rejected',
  );
  return getPublicationDto(tx, actor, pub.id);
}

/** Withdraws a released or `source_updated` answer (05); compilation excludes it from then on. */
export async function withdrawTx(
  tx: Tx,
  actor: Actor,
  publicationId: string,
): Promise<PublicationDto> {
  const pub = await lockForPublication(tx, actor.workspaceId, publicationId, { decisions: false });
  if (!(await isOwner(tx, actor, pub))) {
    throw new KoinosError('forbidden', "Only the source room's disclosure owner can withdraw");
  }
  if (nextPublicationState(PublicationState.parse(pub.state), 'withdraw') === null) {
    throw conflict('not_withdrawable', 'Only a released answer can be withdrawn');
  }
  await tx
    .updateTable('publication')
    .set({ state: 'withdrawn' })
    .where('id', '=', pub.id)
    .execute();
  for (const roomId of bothRooms(pub)) {
    await event(tx, actor, pub, roomId, 'publication.withdrawn', 'withdrawn');
  }
  return getPublicationDto(tx, actor, pub.id);
}

export function releaseCommand(
  db: Db,
  actor: Actor,
  publicationId: string,
  body: ReleaseBody,
): Promise<CommandOutcome<PublicationDto>> {
  return runCommand<PublicationDto>(
    db,
    {
      principalId: actor.principalId,
      commandKey: body.commandKey,
      routeId: RELEASE_ROUTE_ID,
      authorize: (d) => authorizeOwner(d, actor, publicationId),
      params: { id: publicationId },
      body,
    },
    async (tx) => ({ status: 200, body: await releaseTx(tx, actor, publicationId, body) }),
  );
}

function simpleCommand(
  routeId: string,
  run: (tx: Tx, actor: Actor, id: string) => Promise<PublicationDto>,
) {
  return (
    db: Db,
    actor: Actor,
    publicationId: string,
    body: PublicationCommandBody,
  ): Promise<CommandOutcome<PublicationDto>> =>
    runCommand<PublicationDto>(
      db,
      {
        principalId: actor.principalId,
        commandKey: body.commandKey,
        routeId,
        authorize: (d) => authorizeOwner(d, actor, publicationId),
        params: { id: publicationId },
        body,
      },
      async (tx) => ({ status: 200, body: await run(tx, actor, publicationId) }),
    );
}

export const rejectCommand = simpleCommand(REJECT_ROUTE_ID, rejectTx);
export const withdrawCommand = simpleCommand(WITHDRAW_ROUTE_ID, withdrawTx);
