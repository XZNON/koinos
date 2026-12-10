import type { ActionDto, SendAgainBody } from '@koinos/contracts';
import type { Db } from '@koinos/db';
import { sql } from 'kysely';
import type { Actor } from '../authz/actor.js';
import { runCommand, type CommandOutcome } from '../commands/receipts.js';
import { KoinosError } from '../errors.js';
import { appendEvent } from '../feed/append.js';
import { authorizeRoom } from '../places/rooms.js';
import { actionDto } from './dto.js';
import { assertRealPublisher } from './guards.js';
import { placeSourceHolds } from './holds.js';
import { loadActionRoom } from './load.js';
import { lockAction, resolveUnknownNotification } from './outcome.js';

export const SEND_AGAIN_ROUTE_ID = 'POST /actions/:id/send-again';

/**
 * `POST /actions/:id/send-again` (D19, ruling 7): a publisher who has read that a second comment
 * may appear turns an `unknown` action into `retried` and gets a new `proposed` action that points
 * at the same approved revision and needs its own approval and confirm. The original's P0 resolves
 * here. Nothing is sent.
 */
export function sendAgainCommand(
  db: Db,
  actor: Actor,
  actionId: string,
  body: SendAgainBody,
): Promise<CommandOutcome<ActionDto>> {
  return runCommand<ActionDto>(
    db,
    {
      principalId: actor.principalId,
      commandKey: body.commandKey,
      routeId: SEND_AGAIN_ROUTE_ID,
      authorize: async (d) => {
        const roomId = await loadActionRoom(d, actor, actionId);
        await authorizeRoom(d, actor, roomId, 'room.read');
        await assertRealPublisher(d, actor, roomId);
      },
      params: { id: actionId },
      body,
    },
    async (tx) => {
      const original = await lockAction(tx, actionId);
      if (!original || original.workspace_id !== actor.workspaceId) {
        throw new KoinosError('not_found', 'Not found');
      }
      if (original.state !== 'unknown') {
        throw new KoinosError('conflict', 'Only a send in an unknown state can be sent again');
      }
      await tx
        .updateTable('action')
        .set({ state: 'retried', version: sql`version + 1` })
        .where('id', '=', actionId)
        .execute();
      await resolveUnknownNotification(tx, actionId);
      const next = await tx
        .insertInto('action')
        .values({
          workspace_id: original.workspace_id,
          room_id: original.room_id,
          task_id: original.task_id,
          artifact_id: original.artifact_id,
          artifact_revision_id: original.artifact_revision_id,
          connector: original.connector,
          operation: original.operation,
          target: JSON.stringify(original.target),
          audience: JSON.stringify(original.audience),
          created_by: actor.principalId,
          retry_of_action_id: actionId,
        })
        .returningAll()
        .executeTakeFirstOrThrow();
      const revision = await tx
        .selectFrom('artifact_revision')
        .select(['id', 'based_on_decision_revision_ids', 'cites_publication_ids'])
        .where('id', '=', next.artifact_revision_id)
        .executeTakeFirstOrThrow();
      await placeSourceHolds(
        tx,
        { id: next.id, workspaceId: next.workspace_id },
        {
          id: revision.id,
          basedOn: revision.based_on_decision_revision_ids,
          cites: revision.cites_publication_ids,
        },
      );
      const who = {
        actorPrincipalId: actor.principalId,
        realPrincipalId: actor.realPrincipalId,
        workspaceId: original.workspace_id,
        roomId: original.room_id,
        subjectKind: 'action' as const,
      };
      await appendEvent(tx, {
        ...who,
        kind: 'action.state_changed',
        subjectId: actionId,
        payload: { actionId, from: 'unknown', to: 'retried' },
      });
      await appendEvent(tx, {
        ...who,
        kind: 'action.proposed',
        subjectId: next.id,
        payload: {
          actionId: next.id,
          artifactId: next.artifact_id,
          artifactRevisionId: next.artifact_revision_id,
          retryOf: actionId,
        },
      });
      return { status: 201, body: await actionDto(tx, actor, next) };
    },
  );
}
