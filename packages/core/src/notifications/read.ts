import {
  NotificationPriority,
  NotificationState,
  SubjectKind,
  type NotificationDto,
  type NotificationListDto,
  type NotificationsQuery,
} from '@koinos/contracts';
import type { Db } from '@koinos/db';
import type { Actor } from '../authz/actor.js';
import { roomAccessOf } from '../authz/readers.js';

const MAX_ITEMS = 200;

/**
 * `GET /notifications`: the actor's own notifications, P0 first, then priority, newest first
 * (ruling 12). Without a `state` filter only `created` and `seen` are listed. `after` returns
 * items with a greater uuid v7. `roomName` is present only while the actor can still read the room
 * (ruling 11, INV-26); no content of the subject is ever read here.
 */
export async function listNotifications(
  db: Db,
  actor: Actor,
  query: Partial<NotificationsQuery> = {},
  limit: number = MAX_ITEMS,
): Promise<NotificationListDto> {
  let q = db
    .selectFrom('notification')
    .select([
      'id',
      'priority',
      'kind',
      'state',
      'room_id',
      'subject_kind',
      'subject_id',
      'created_at',
      'seen_at',
    ])
    .where('workspace_id', '=', actor.workspaceId)
    .where('principal_id', '=', actor.principalId);
  q = query.state
    ? q.where('state', '=', query.state)
    : q.where('state', 'in', ['created', 'seen']);
  if (query.priority !== undefined) q = q.where('priority', '=', query.priority);
  if (query.after) q = q.where('id', '>', query.after);
  const rows = await q
    .orderBy('priority', 'asc')
    .orderBy('id', 'desc')
    .limit(Math.min(limit, MAX_ITEMS))
    .execute();

  const roomIds = [...new Set(rows.flatMap((r) => (r.room_id ? [r.room_id] : [])))];
  const names = new Map<string, string>();
  for (const roomId of roomIds) {
    const access = await roomAccessOf(db, actor.workspaceId, actor.principalId, roomId);
    if (access.access !== 'direct') continue;
    const room = await db
      .selectFrom('room')
      .select('name')
      .where('id', '=', roomId)
      .where('workspace_id', '=', actor.workspaceId)
      .executeTakeFirst();
    if (room) names.set(roomId, room.name);
  }

  const counts = await db
    .selectFrom('notification')
    .select((eb) => [
      eb.fn.countAll<string>().filterWhere('state', '=', 'created').as('unread'),
      eb.fn
        .countAll<string>()
        .filterWhere('priority', '=', 0)
        .filterWhere('state', 'in', ['created', 'seen'])
        .as('p0'),
    ])
    .where('workspace_id', '=', actor.workspaceId)
    .where('principal_id', '=', actor.principalId)
    .executeTakeFirstOrThrow();

  const items: NotificationDto[] = rows.flatMap((r) => {
    const subjectKind = SubjectKind.safeParse(r.subject_kind);
    if (!subjectKind.success) return [];
    return [
      {
        id: r.id,
        priority: NotificationPriority.parse(r.priority),
        kind: r.kind,
        state: NotificationState.parse(r.state),
        roomId: r.room_id,
        subjectKind: subjectKind.data,
        subjectId: r.subject_id,
        roomName: r.room_id ? (names.get(r.room_id) ?? null) : null,
        createdAt: r.created_at.toISOString(),
        seenAt: r.seen_at ? r.seen_at.toISOString() : null,
      },
    ];
  });
  return { items, unreadCount: Number(counts.unread), p0Count: Number(counts.p0) };
}
