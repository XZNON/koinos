import type { Db } from '@koinos/db';
import { KoinosError } from '../../errors.js';
import type { Actor } from '../actor.js';
import { authorizeRoom } from '../load.js';

/** `notification.open` re-checks the subject when a notification is opened (INV-26). */
export const NOTIFICATION_OPS = ['notification.open'] as const;

export interface NotificationSubject {
  subjectKind: string;
  subjectId: string;
  roomId: string | null;
}

/** Throws `not_found` unless the actor may still open the subject. */
export type SubjectCheck = (db: Db, actor: Actor, subject: NotificationSubject) => Promise<void>;

/**
 * Append-only registry (11, shared-file rules): subject kind to its check. S5, S6, S9 and S10
 * append their kinds. A kind without an entry falls back to `room.read` on the notification's room.
 */
export const SUBJECT_CHECKS: Record<string, SubjectCheck> = {
  // S6: an action or a draft is readable through its room (INV-26); an `ask_only` member gets 404.
  action: (db, actor, subject) => checkSendsSubject(db, actor, subject, 'action'),
  artifact: (db, actor, subject) => checkSendsSubject(db, actor, subject, 'artifact'),
  // S5: a task is readable through its room (INV-26).
  task: (db, actor, subject) => checkSendsSubject(db, actor, subject, 'task'),
  // S8: a handoff is visible to its grantor and recipient while they can still read the room (INV-26).
  handoff: checkHandoffSubject,
  // S10: a publication is readable by `direct` members of its source room, and, once released, by
  // readers of its audience room (INV-26). Anything else is not_found.
  publication: checkPublicationSubject,
};

async function checkSendsSubject(
  db: Db,
  actor: Actor,
  subject: NotificationSubject,
  table: 'action' | 'artifact' | 'task',
): Promise<void> {
  const row = await db
    .selectFrom(table)
    .select('room_id')
    .where('id', '=', subject.subjectId)
    .where('workspace_id', '=', actor.workspaceId)
    .executeTakeFirst();
  if (!row) throw new KoinosError('not_found', 'Not found');
  await authorizeRoom(db, actor, row.room_id, 'room.read');
}

async function checkHandoffSubject(
  db: Db,
  actor: Actor,
  subject: NotificationSubject,
): Promise<void> {
  const row = await db
    .selectFrom('handoff as h')
    .leftJoin('task as t', 't.id', 'h.task_id')
    .select(['h.from_principal_id', 'h.to_principal_id', 'h.room_id', 't.room_id as task_room_id'])
    .where('h.id', '=', subject.subjectId)
    .where('h.workspace_id', '=', actor.workspaceId)
    .executeTakeFirst();
  const roomId = row?.room_id ?? row?.task_room_id;
  if (
    !row ||
    !roomId ||
    (row.from_principal_id !== actor.principalId && row.to_principal_id !== actor.principalId)
  ) {
    throw new KoinosError('not_found', 'Not found');
  }
  await authorizeRoom(db, actor, roomId, 'room.read');
}

async function checkPublicationSubject(
  db: Db,
  actor: Actor,
  subject: NotificationSubject,
): Promise<void> {
  const row = await db
    .selectFrom('publication')
    .select(['source_room_id', 'audience_room_id', 'state'])
    .where('id', '=', subject.subjectId)
    .where('workspace_id', '=', actor.workspaceId)
    .executeTakeFirst();
  if (!row) throw new KoinosError('not_found', 'Not found');
  const direct = await db
    .selectFrom('room_member')
    .select('principal_id')
    .where('room_id', '=', row.source_room_id)
    .where('principal_id', '=', actor.principalId)
    .where('access', '=', 'direct')
    .executeTakeFirst();
  if (direct) {
    // Still a member of the source room: it must also still be readable (INV-26).
    await authorizeRoom(db, actor, row.source_room_id, 'room.read');
    return;
  }
  if (row.state !== 'released' && row.state !== 'source_updated') {
    throw new KoinosError('not_found', 'Not found');
  }
  await authorizeRoom(db, actor, row.audience_room_id, 'room.read');
}

/** Denies by default: no registered check and no room is `not_found` (INV-26). */
export async function checkNotificationOpen(
  db: Db,
  actor: Actor,
  subject: NotificationSubject,
): Promise<void> {
  const registered = SUBJECT_CHECKS[subject.subjectKind];
  if (registered) return registered(db, actor, subject);
  if (!subject.roomId) throw new KoinosError('not_found', 'Not found');
  await authorizeRoom(db, actor, subject.roomId, 'room.read');
}
