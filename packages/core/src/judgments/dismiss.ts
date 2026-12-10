import type { DismissJudgmentBody, JudgmentDismissedPayload } from '@koinos/contracts';
import type { Db } from '@koinos/db';
import type { Actor } from '../authz/actor.js';
import { runCommand, type CommandOutcome } from '../commands/receipts.js';
import { KoinosError } from '../errors.js';
import { appendEvent } from '../feed/append.js';
import { authorizeRoom } from '../places/rooms.js';

export const DISMISS_JUDGMENT_ROUTE_ID = 'POST /judgments/:id/dismiss';

/** The advisory that was shown: decided and above threshold. Anything else is not_found. */
async function shownJudgment(db: Db, actor: Actor, id: string) {
  const row = await db
    .selectFrom('judgment')
    .select(['room_id', 'state', 'output'])
    .where('id', '=', id)
    .where('workspace_id', '=', actor.workspaceId)
    .executeTakeFirst();
  const shown = (row?.output as { shown?: boolean } | null | undefined)?.shown === true;
  if (!row || !row.room_id || row.state !== 'decided' || !shown) {
    throw new KoinosError('not_found', 'Not found');
  }
  return row.room_id;
}

/**
 * `POST /judgments/:id/dismiss` (06, ruling 7): hides the advisory for every viewer. Any reader of
 * the subject room may dismiss; a second dismissal is 204 with no new event. Writes the judgment's
 * `dismissed_*` columns and one event, nothing else (INV-11).
 */
export function dismissJudgmentCommand(
  db: Db,
  actor: Actor,
  id: string,
  body: DismissJudgmentBody,
): Promise<CommandOutcome<null>> {
  return runCommand<null>(
    db,
    {
      principalId: actor.principalId,
      commandKey: body.commandKey,
      routeId: DISMISS_JUDGMENT_ROUTE_ID,
      params: { id },
      authorize: async (d) => {
        await authorizeRoom(d, actor, await shownJudgment(d, actor, id), 'room.read');
      },
    },
    async (tx) => {
      const row = await tx
        .selectFrom('judgment')
        .select(['room_id', 'subject_kind', 'subject_id', 'dismissed_at'])
        .where('id', '=', id)
        .where('workspace_id', '=', actor.workspaceId)
        .forUpdate()
        .executeTakeFirst();
      if (!row?.room_id) throw new KoinosError('not_found', 'Not found');
      if (row.dismissed_at === null) {
        await tx
          .updateTable('judgment')
          .set({ dismissed_at: new Date(), dismissed_by: actor.principalId })
          .where('id', '=', id)
          .execute();
        const payload: JudgmentDismissedPayload = {
          judgmentId: id,
          subjectKind: row.subject_kind as JudgmentDismissedPayload['subjectKind'],
          subjectId: row.subject_id,
        };
        await appendEvent(tx, {
          workspaceId: actor.workspaceId,
          roomId: row.room_id,
          kind: 'judgment.dismissed',
          subjectKind: 'judgment',
          subjectId: id,
          actorPrincipalId: actor.principalId,
          realPrincipalId: actor.realPrincipalId,
          payload,
        });
      }
      return { status: 204, body: null };
    },
  );
}
