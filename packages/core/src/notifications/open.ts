import { SubjectKind, type OpenNotificationResult } from '@koinos/contracts';
import type { Db } from '@koinos/db';
import type { Actor } from '../authz/actor.js';
import { checkNotificationOpen } from '../authz/ops/notifications.js';
import { runCommand, type CommandOutcome } from '../commands/receipts.js';
import { KoinosError } from '../errors.js';

export const OPEN_NOTIFICATION_ROUTE_ID = 'POST /notifications/:id/open';

/**
 * `POST /notifications/:id/open` (INV-26): only the recipient may open it, and the subject is
 * checked again now (`notification.open`). Lost access is `not_found` and the notification stays
 * unseen. Success marks it `seen`; it never resolves it, so a P0 stays until its subject resolves.
 */
export function openNotificationCommand(
  db: Db,
  actor: Actor,
  notificationId: string,
  commandKey: string,
): Promise<CommandOutcome<OpenNotificationResult>> {
  const authorize = async (d: Db): Promise<OpenNotificationResult> => {
    const row = await d
      .selectFrom('notification')
      .select(['room_id', 'subject_kind', 'subject_id'])
      .where('id', '=', notificationId)
      .where('workspace_id', '=', actor.workspaceId)
      .where('principal_id', '=', actor.principalId)
      .executeTakeFirst();
    const kind = row ? SubjectKind.safeParse(row.subject_kind) : null;
    if (!row || !kind?.success) throw new KoinosError('not_found', 'Not found');
    await checkNotificationOpen(d, actor, {
      subjectKind: row.subject_kind,
      subjectId: row.subject_id,
      roomId: row.room_id,
    });
    return { subject: { kind: kind.data, id: row.subject_id, roomId: row.room_id } };
  };
  return runCommand<OpenNotificationResult>(
    db,
    {
      principalId: actor.principalId,
      commandKey,
      routeId: OPEN_NOTIFICATION_ROUTE_ID,
      authorize: async (d) => {
        await authorize(d);
      },
      params: { id: notificationId },
    },
    async (tx) => {
      const result = await authorize(tx);
      await tx
        .updateTable('notification')
        .set({ state: 'seen', seen_at: new Date() })
        .where('id', '=', notificationId)
        .where('state', '=', 'created')
        .execute();
      return { status: 200, body: result };
    },
  );
}
