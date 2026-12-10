import type { ActionDto, CancelActionBody, ProposeSendBody } from '@koinos/contracts';
import type { Db, Tx } from '@koinos/db';
import { sql } from 'kysely';
import type { Actor } from '../authz/actor.js';
import { runCommand, type CommandOutcome, type CommandResult } from '../commands/receipts.js';
import type { ConnectorRegistry } from '../connectors/registry.js';
import { KoinosError } from '../errors.js';
import { appendEvent } from '../feed/append.js';
import { authorizeRoom } from '../places/rooms.js';
import { retireActiveApprovals } from './approvals.js';
import { actionDto } from './dto.js';
import { assertController, holdsPublisher, isRealPerson, lockRoomGeneration } from './guards.js';
import { lockActionOrThrow } from './locks.js';
import { placeSourceHolds } from './holds.js';
import { authorizeAction, loadArtifactRoom } from './load.js';
import { assertRunGeneration, authorizeRunRoom, type RunWrite } from './run-guards.js';

export const PROPOSE_ROUTE_ID = 'POST /artifacts/:id/actions';
export const CANCEL_ROUTE_ID = 'POST /actions/:id/cancel';

/**
 * `POST /artifacts/:id/actions` G: proposes a Jira comment on the draft's head revision. C-4: no
 * registered Jira connector or no live installation is `422 connector_unavailable`; `cloudId`
 * comes from the installation, never from the client.
 */
export function proposeSendCommand(
  db: Db,
  actor: Actor,
  connectors: ConnectorRegistry,
  artifactId: string,
  body: ProposeSendBody,
  run?: RunWrite,
  person?: Actor,
): Promise<CommandOutcome<ActionDto>> {
  const who = person ?? actor;
  return runCommand<ActionDto>(
    db,
    {
      principalId: actor.principalId,
      commandKey: body.commandKey,
      routeId: PROPOSE_ROUTE_ID,
      authorize: async (d) => {
        const roomId = await loadArtifactRoom(d, who, artifactId);
        if (run) return authorizeRunRoom(roomId, run);
        await authorizeRoom(d, who, roomId, 'room.read');
        await assertController(d, who, roomId);
      },
      params: { id: artifactId },
      body,
    },
    (tx) => proposeSendTx(tx, actor, connectors, artifactId, body, run),
  );
}

/** The propose inside a transaction, for the command and for race tests. */
export async function proposeSendTx(
  tx: Tx,
  actor: Actor,
  connectors: ConnectorRegistry,
  artifactId: string,
  body: ProposeSendBody,
  run?: RunWrite,
): Promise<CommandResult<ActionDto>> {
  const artifact = await tx
    .selectFrom('artifact')
    .selectAll()
    .where('id', '=', artifactId)
    .where('workspace_id', '=', actor.workspaceId)
    .forUpdate()
    .executeTakeFirstOrThrow();
  if (run) await assertRunGeneration(tx, run.auth, artifact.room_id);
  else {
    await lockRoomGeneration(tx, actor.workspaceId, artifact.room_id, body.controlGeneration);
  }
  const installation = await tx
    .selectFrom('forge_installation')
    .select('cloud_id')
    .where('workspace_id', '=', actor.workspaceId)
    .where('revoked_at', 'is', null)
    .executeTakeFirst();
  if (!connectors.get(body.connector) || !installation) {
    throw new KoinosError('connector_unavailable', 'Jira is not connected to this workspace');
  }
  const head = await tx
    .selectFrom('artifact_revision')
    .select(['id', 'based_on_decision_revision_ids', 'cites_publication_ids'])
    .where('artifact_id', '=', artifactId)
    .where('rev_no', '=', artifact.head_rev_no)
    .executeTakeFirstOrThrow();
  const row = await tx
    .insertInto('action')
    .values({
      workspace_id: actor.workspaceId,
      room_id: artifact.room_id,
      task_id: artifact.task_id,
      artifact_id: artifactId,
      artifact_revision_id: head.id,
      connector: body.connector,
      operation: body.operation,
      target: JSON.stringify({
        cloudId: installation.cloud_id,
        issueKey: body.target.issueKey,
      }),
      audience: JSON.stringify(body.audience),
      created_by: actor.principalId,
    })
    .returningAll()
    .executeTakeFirstOrThrow();
  await placeSourceHolds(
    tx,
    { id: row.id, workspaceId: actor.workspaceId },
    {
      id: head.id,
      basedOn: head.based_on_decision_revision_ids,
      cites: head.cites_publication_ids,
    },
  );
  await appendEvent(tx, {
    workspaceId: actor.workspaceId,
    roomId: artifact.room_id,
    kind: 'action.proposed',
    subjectKind: 'action',
    subjectId: row.id,
    actorPrincipalId: actor.principalId,
    realPrincipalId: actor.realPrincipalId,
    payload: { actionId: row.id, artifactId, artifactRevisionId: head.id },
  });
  return { status: 201, body: await actionDto(tx, actor, row) };
}

/** `GET /actions/:id`. */
export async function getAction(db: Db, actor: Actor, actionId: string): Promise<ActionDto> {
  await authorizeAction(db, actor, actionId);
  const row = await db
    .selectFrom('action')
    .selectAll()
    .where('id', '=', actionId)
    .where('workspace_id', '=', actor.workspaceId)
    .executeTakeFirstOrThrow();
  return actionDto(db, actor, row);
}

/**
 * `POST /actions/:id/cancel`: a `proposed` action ends `cancelled`; its approvals retire
 * (`cancelled`) and its active holds void. The creator or a publisher may cancel.
 */
export function cancelActionCommand(
  db: Db,
  actor: Actor,
  actionId: string,
  body: CancelActionBody,
): Promise<CommandOutcome<ActionDto>> {
  return runCommand<ActionDto>(
    db,
    {
      principalId: actor.principalId,
      commandKey: body.commandKey,
      routeId: CANCEL_ROUTE_ID,
      authorize: async (d) => {
        const roomId = await authorizeAction(d, actor, actionId);
        const action = await d
          .selectFrom('action')
          .select('created_by')
          .where('id', '=', actionId)
          .executeTakeFirstOrThrow();
        const publisher =
          (await isRealPerson(d, actor)) &&
          (await holdsPublisher(d, actor.workspaceId, roomId, actor.principalId));
        if (action.created_by !== actor.principalId && !publisher) {
          throw new KoinosError('forbidden', 'Only the creator or a publisher can cancel a send');
        }
      },
      params: { id: actionId },
      body,
    },
    async (tx) => {
      const action = await lockActionOrThrow(tx, actionId, actor.workspaceId);
      if (action.state !== 'proposed') {
        throw new KoinosError('conflict', 'Only a proposed send can be cancelled');
      }
      await retireActiveApprovals(
        tx,
        { workspaceId: actor.workspaceId, actionIds: [actionId] },
        'cancelled',
        { actorPrincipalId: actor.principalId, realPrincipalId: actor.realPrincipalId },
      );
      await tx
        .updateTable('hold')
        .set({ state: 'void' })
        .where('action_id', '=', actionId)
        .where('state', '=', 'active')
        .execute();
      const cancelled = await tx
        .updateTable('action')
        .set({ state: 'cancelled', version: sql`version + 1` })
        .where('id', '=', actionId)
        .returningAll()
        .executeTakeFirstOrThrow();
      await appendEvent(tx, {
        workspaceId: actor.workspaceId,
        roomId: action.room_id,
        kind: 'action.state_changed',
        subjectKind: 'action',
        subjectId: actionId,
        actorPrincipalId: actor.principalId,
        realPrincipalId: actor.realPrincipalId,
        payload: { actionId, from: 'proposed', to: 'cancelled' },
      });
      return { status: 200, body: await actionDto(tx, actor, cancelled) };
    },
  );
}
