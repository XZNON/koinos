import {
  EventKind,
  FEED_DEFAULT_LIMIT,
  FEED_MAX_LIMIT,
  SubjectKind,
  type EventDto,
  type EventPageDto,
} from '@koinos/contracts';
import { int8ToNumber, type Db } from '@koinos/db';
import { KoinosError } from '../errors.js';
import { principalRefs } from '../places/principals.js';

export interface ReadEventsInput {
  workspaceId: string;
  roomId: string;
  after?: number;
  limit?: number;
  kind?: EventKind;
}

/**
 * Events with `seq > after` in order, the room's latest `seq` and whether more remain (06 §Feed).
 * The caller has already authorized `room.read`.
 */
export async function readEvents(db: Db, input: ReadEventsInput): Promise<EventPageDto> {
  const limit = Math.min(Math.max(input.limit ?? FEED_DEFAULT_LIMIT, 1), FEED_MAX_LIMIT);
  const room = await db
    .selectFrom('room')
    .select('last_seq')
    .where('id', '=', input.roomId)
    .where('workspace_id', '=', input.workspaceId)
    .executeTakeFirst();
  if (!room) throw new KoinosError('not_found', 'Not found');

  let query = db
    .selectFrom('event')
    .selectAll()
    .where('room_id', '=', input.roomId)
    .where('seq', '>', String(input.after ?? 0));
  if (input.kind) query = query.where('kind', '=', input.kind);
  const rows = await query
    .orderBy('seq')
    .limit(limit + 1)
    .execute();
  const page = rows.slice(0, limit);
  const refs = await principalRefs(
    db,
    input.workspaceId,
    page.map((r) => r.actor_principal_id),
  );
  const items: EventDto[] = page.map((r) => {
    const actor = refs.get(r.actor_principal_id);
    if (!actor) throw new KoinosError('internal', 'Event actor is missing');
    return {
      seq: int8ToNumber(r.seq),
      kind: EventKind.parse(r.kind),
      subjectKind: SubjectKind.parse(r.subject_kind),
      subjectId: r.subject_id,
      actor,
      realPrincipalId: r.real_principal_id,
      payload: r.payload as Record<string, unknown>,
      createdAt: r.created_at.toISOString(),
    };
  });
  return { items, lastSeq: int8ToNumber(room.last_seq), hasMore: rows.length > limit };
}
