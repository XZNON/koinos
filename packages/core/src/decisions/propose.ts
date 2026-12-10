import type { DecisionRevisionDto, ProposeDecisionBody } from '@koinos/contracts';
import type { Db, Tx } from '@koinos/db';
import type { Actor } from '../authz/actor.js';
import { roomRoleHolders } from '../authz/roles.js';
import { runCommand, type CommandOutcome } from '../commands/receipts.js';
import { KoinosError } from '../errors.js';
import { appendEvent } from '../feed/append.js';
import { writeNotification } from '../notifications/write.js';
import { authorizeRoom } from '../places/rooms.js';
import { revisionDto } from './read.js';

export const PROPOSE_ROUTE_ID = 'POST /rooms/:id/decisions';

/**
 * Proposes a revision of `key` in the room (D08): a new key is created with `ON CONFLICT DO
 * NOTHING` and then locked; an existing key is locked `FOR UPDATE`. `expectedHeadRevNo` must be the
 * approved head (`head_moved`), the release scope is fixed at key creation (ruling 2), and the
 * revision records the head it was proposed on (ruling 1). `rev_no` is `max + 1`.
 */
export async function proposeDecisionTx(
  tx: Tx,
  actor: Actor,
  roomId: string,
  body: Omit<ProposeDecisionBody, 'commandKey'>,
  run?: { runId: string },
): Promise<DecisionRevisionDto> {
  // Lock order task, room, decision, action, approval (#36 Q7): the room first, like a save.
  await tx.selectFrom('room').select('id').where('id', '=', roomId).forUpdate().execute();
  await tx
    .insertInto('decision')
    .values({
      workspace_id: actor.workspaceId,
      room_id: roomId,
      key: body.key,
      release_scope: body.releaseScope,
    })
    .onConflict((oc) => oc.columns(['room_id', 'key']).doNothing())
    .execute();
  const decision = await tx
    .selectFrom('decision')
    .selectAll()
    .where('room_id', '=', roomId)
    .where('key', '=', body.key)
    .forUpdate()
    .executeTakeFirstOrThrow();
  if (decision.release_scope !== body.releaseScope) {
    throw new KoinosError('validation_failed', 'The release scope of a decision cannot change');
  }
  if (decision.head_rev_no !== body.expectedHeadRevNo) {
    throw new KoinosError('head_moved', 'The decision changed since you opened it', {
      headRevNo: decision.head_rev_no,
    });
  }
  if (body.sourceMessageIds.length > 0) {
    const found = await tx
      .selectFrom('message')
      .select('id')
      .where('room_id', '=', roomId)
      .where('id', 'in', [...body.sourceMessageIds])
      .execute();
    if (found.length !== new Set(body.sourceMessageIds).size) {
      throw new KoinosError('validation_failed', 'A source message is not in this room');
    }
  }
  const head = await tx
    .selectFrom('decision_revision')
    .select('id')
    .where('decision_id', '=', decision.id)
    .where('status', '=', 'approved')
    .executeTakeFirst();
  const max = await tx
    .selectFrom('decision_revision')
    .select((eb) => eb.fn.max('rev_no').as('n'))
    .where('decision_id', '=', decision.id)
    .executeTakeFirstOrThrow();
  const row = await tx
    .insertInto('decision_revision')
    .values({
      decision_id: decision.id,
      rev_no: (max.n ?? 0) + 1,
      value: body.value,
      rationale: body.rationale,
      source_message_ids: [...body.sourceMessageIds],
      supersedes_revision_id: head?.id ?? null,
      proposed_by: actor.principalId,
      proposed_in_run_id: run?.runId ?? null,
    })
    .returningAll()
    .executeTakeFirstOrThrow();
  await appendEvent(tx, {
    workspaceId: actor.workspaceId,
    roomId,
    kind: 'decision_revision.proposed',
    subjectKind: 'decision_revision',
    subjectId: row.id,
    actorPrincipalId: actor.principalId,
    realPrincipalId: actor.realPrincipalId,
    payload: { decisionId: decision.id, revNo: row.rev_no },
  });
  for (const holder of await roomRoleHolders(tx, actor.workspaceId, roomId, 'decision_authority')) {
    await writeNotification(tx, {
      workspaceId: actor.workspaceId,
      principalId: holder,
      priority: 2,
      kind: 'decision_revision.proposed',
      roomId,
      subjectKind: 'decision_revision',
      subjectId: row.id,
      dedupeKey: `decision_revision.proposed:${row.id}`,
    });
  }
  return revisionDto(row);
}

/** `POST /rooms/:id/decisions`: any member who can post proposes; only an authority approves. */
export function proposeDecisionCommand(
  db: Db,
  actor: Actor,
  roomId: string,
  body: ProposeDecisionBody,
): Promise<CommandOutcome<DecisionRevisionDto>> {
  return runCommand<DecisionRevisionDto>(
    db,
    {
      principalId: actor.principalId,
      commandKey: body.commandKey,
      routeId: PROPOSE_ROUTE_ID,
      authorize: async (d) => {
        await authorizeRoom(d, actor, roomId, 'room.read');
        await authorizeRoom(d, actor, roomId, 'room.post');
      },
      params: { id: roomId },
      body,
    },
    async (tx) => ({ status: 201, body: await proposeDecisionTx(tx, actor, roomId, body) }),
  );
}
