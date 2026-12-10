import type { EventKind, SubjectKind } from '@koinos/contracts';
import { int8ToNumber, type Tx } from '@koinos/db';
import { sql } from 'kysely';
import { KoinosError } from '../errors.js';
import { enqueueJudgmentForEvent } from './judgment-trigger.js';

export interface AppendEventInput {
  workspaceId: string;
  roomId: string;
  kind: EventKind;
  subjectKind: SubjectKind;
  subjectId: string;
  actorPrincipalId: string;
  realPrincipalId: string;
  payload?: Record<string, unknown>;
}

/**
 * Writes one feed event: increments `room.last_seq` and inserts the event with that value, in the
 * caller's transaction (INV-23). The room row stays locked until commit, so concurrent writers
 * queue and `seq` is gap-free and in commit order.
 */
export async function appendEvent(
  tx: Tx,
  input: AppendEventInput,
): Promise<{ id: string; seq: number }> {
  const room = await tx
    .updateTable('room')
    .set({ last_seq: sql<string>`last_seq + 1` })
    .where('id', '=', input.roomId)
    .where('workspace_id', '=', input.workspaceId)
    .returning(['last_seq', 'judgments_enabled'])
    .executeTakeFirst();
  if (!room) throw new KoinosError('not_found', 'Not found');
  const seq = int8ToNumber(room.last_seq);
  const event = await tx
    .insertInto('event')
    .values({
      workspace_id: input.workspaceId,
      room_id: input.roomId,
      seq,
      kind: input.kind,
      subject_kind: input.subjectKind,
      subject_id: input.subjectId,
      actor_principal_id: input.actorPrincipalId,
      real_principal_id: input.realPrincipalId,
      payload: JSON.stringify(input.payload ?? {}),
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  // DN-8: a room with judgments enabled gets a `judgment.evaluate` job in this transaction (enqueue only, INV-11).
  if (room.judgments_enabled) {
    await enqueueJudgmentForEvent(tx, {
      workspaceId: input.workspaceId,
      roomId: input.roomId,
      kind: input.kind,
      subjectId: input.subjectId,
      actorPrincipalId: input.actorPrincipalId,
      seq,
      payload: input.payload,
    });
  }
  return { id: event.id, seq };
}
