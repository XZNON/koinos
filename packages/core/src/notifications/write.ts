import type { Db } from '@koinos/db';

export interface NotificationInput {
  workspaceId: string;
  principalId: string;
  /** 0 (never expires) to 3. */
  priority: 0 | 1 | 2 | 3;
  kind: string;
  roomId?: string;
  /** The subject is referenced, never copied: the content is authorized when the notification is opened. */
  subjectKind: string;
  subjectId: string;
  /** One notification per `(principalId, dedupeKey)` (INV-24). */
  dedupeKey: string;
}

/** Inserts a notification unless the same `dedupeKey` exists. `db` may be a transaction. */
export async function writeNotification(
  db: Db,
  input: NotificationInput,
): Promise<{ created: boolean }> {
  const row = await db
    .insertInto('notification')
    .values({
      workspace_id: input.workspaceId,
      principal_id: input.principalId,
      priority: input.priority,
      kind: input.kind,
      room_id: input.roomId ?? null,
      subject_kind: input.subjectKind,
      subject_id: input.subjectId,
      dedupe_key: input.dedupeKey,
    })
    .onConflict((oc) => oc.columns(['principal_id', 'dedupe_key']).doNothing())
    .returning('id')
    .executeTakeFirst();
  return { created: row !== undefined };
}
