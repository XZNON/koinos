import {
  HouseLevel,
  type CreateHouseBody,
  type HouseDto,
  type HouseGrantDto,
  type HouseSummaryDto,
  type SetGrantBody,
} from '@koinos/contracts';
import type { Db, Tx } from '@koinos/db';
import { sql } from 'kysely';
import type { Actor } from '../authz/actor.js';
import { buildAgentDtos } from '../agents/read.js';
import { listHouseDecisionHeads } from '../decisions/read.js';
import { check } from '../authz/check.js';
import { authorizeHouse } from '../authz/load.js';
import { runCommand, type CommandOutcome } from '../commands/receipts.js';
import { KoinosError } from '../errors.js';
import { appendEvent } from '../feed/append.js';
import { lockRooms } from '../sends/locks.js';
import { runAccessLossHooks } from './access-loss-hooks.js';
import { lockHandoffTasks } from './handoff-locks.js';
import { removeRowsSideEffects } from './members.js';
import { principalRefs } from './principals.js';
import { listRooms } from './rooms.js';

export const CREATE_HOUSE_ROUTE_ID = 'POST /houses';
export const SET_GRANT_ROUTE_ID = 'PUT /houses/:id/grants/:principalId';
export const REVOKE_GRANT_ROUTE_ID = 'DELETE /houses/:id/grants/:principalId';

const notFound = (): KoinosError => new KoinosError('not_found', 'Not found');

/**
 * `GET /houses`: Houses where the actor holds a grant. A workspace admin sees every House's
 * metadata (ruling 3b), but never its rooms except through their own grants.
 */
export async function listHouses(db: Db, actor: Actor): Promise<HouseSummaryDto[]> {
  let q = db
    .selectFrom('house as h')
    .leftJoin('house_grant as g', (j) =>
      j.onRef('g.house_id', '=', 'h.id').on('g.principal_id', '=', actor.principalId),
    )
    .select(['h.id', 'h.name', 'g.level as g_level', 'g.is_admin as g_admin'])
    .where('h.workspace_id', '=', actor.workspaceId);
  if (!actor.isAdmin) q = q.where('g.principal_id', 'is not', null);
  const rows = await q.orderBy('h.created_at').orderBy('h.id').execute();
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    myGrant: r.g_level ? { level: HouseLevel.parse(r.g_level), isAdmin: r.g_admin ?? false } : null,
  }));
}

export async function getHouse(db: Db, actor: Actor, houseId: string): Promise<HouseDto> {
  const resource = await authorizeHouse(db, actor, houseId, 'house.read');
  const house = await db
    .selectFrom('house')
    .select(['id', 'name', 'director_agent_id'])
    .where('id', '=', houseId)
    .where('workspace_id', '=', actor.workspaceId)
    .executeTakeFirstOrThrow();
  const grants = await db
    .selectFrom('house_grant')
    .select(['principal_id', 'level', 'is_admin'])
    .where('house_id', '=', houseId)
    .where('workspace_id', '=', actor.workspaceId)
    .execute();
  const refs = await principalRefs(db, actor.workspaceId, [
    ...grants.map((g) => g.principal_id),
    ...(house.director_agent_id ? [house.director_agent_id] : []),
  ]);
  const grantDtos: HouseGrantDto[] = grants.flatMap((g) => {
    const principal = refs.get(g.principal_id);
    return principal ? [{ principal, level: HouseLevel.parse(g.level), isAdmin: g.is_admin }] : [];
  });
  const houseAgents = await db
    .selectFrom('agent_definition')
    .select('principal_id')
    .distinct()
    .where('house_id', '=', houseId)
    .where('scope', '=', 'house')
    .where('status', '<>', 'retired')
    .execute();
  const agents = await buildAgentDtos(
    db,
    actor,
    houseAgents.map((a) => a.principal_id),
  );
  return {
    id: house.id,
    name: house.name,
    myGrant: resource.grant,
    grants: grantDtos.sort((a, b) =>
      a.principal.displayName.localeCompare(b.principal.displayName),
    ),
    // Rooms only through the actor's own access, never because they administer the workspace.
    rooms: await listRooms(db, actor, { houseId }),
    agents,
    decisionHeads: await listHouseDecisionHeads(db, actor, houseId),
  };
}

/**
 * Creates a House in the caller's transaction: `house.create` is checked here too, and the actor
 * becomes its admin with a full grant. Shared by `POST /houses` and an approved space proposal (D25).
 */
export async function createHouseTx(
  tx: Tx,
  actor: Actor,
  name: string,
  spaceProposalId?: string,
): Promise<string> {
  check(actor, 'house.create', { kind: 'workspace', workspaceId: actor.workspaceId });
  const house = await tx
    .insertInto('house')
    .values({
      workspace_id: actor.workspaceId,
      name,
      space_proposal_id: spaceProposalId ?? null,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  await tx
    .insertInto('house_grant')
    .values({
      workspace_id: actor.workspaceId,
      house_id: house.id,
      principal_id: actor.principalId,
      level: 'full',
      is_admin: true,
    })
    .execute();
  return house.id;
}

/** `POST /houses`: a workspace admin creates a House and becomes its full-grant admin. */
export function createHouseCommand(
  db: Db,
  actor: Actor,
  body: CreateHouseBody,
): Promise<CommandOutcome<HouseDto>> {
  const authorize = (): Promise<void> => {
    check(actor, 'house.create', { kind: 'workspace', workspaceId: actor.workspaceId });
    return Promise.resolve();
  };
  return runCommand<HouseDto>(
    db,
    {
      principalId: actor.principalId,
      commandKey: body.commandKey,
      routeId: CREATE_HOUSE_ROUTE_ID,
      authorize,
      body,
    },
    async (tx) => {
      const houseId = await createHouseTx(tx, actor, body.name);
      return { status: 201, body: await getHouse(tx, actor, houseId) };
    },
  );
}

/** `PUT /houses/:id/grants/:principalId`: a workspace or House admin sets a grant. */
export function setGrantCommand(
  db: Db,
  actor: Actor,
  houseId: string,
  principalId: string,
  body: SetGrantBody,
): Promise<CommandOutcome<HouseGrantDto>> {
  const authorize = async (d: Db): Promise<void> => {
    await authorizeHouse(d, actor, houseId, 'house.grants.set');
  };
  return runCommand<HouseGrantDto>(
    db,
    {
      principalId: actor.principalId,
      commandKey: body.commandKey,
      routeId: SET_GRANT_ROUTE_ID,
      authorize,
      params: { id: houseId, principalId },
      body,
    },
    async (tx) => {
      await authorize(tx);
      const target = await tx
        .selectFrom('principal')
        .select(['id', 'kind', 'status'])
        .where('id', '=', principalId)
        .where('workspace_id', '=', actor.workspaceId)
        .executeTakeFirst();
      if (!target) throw notFound();
      if (target.kind === 'system' || target.status !== 'active') {
        throw new KoinosError('validation_failed', 'This principal cannot hold a grant');
      }
      const before = await tx
        .selectFrom('house_grant')
        .select('level')
        .where('house_id', '=', houseId)
        .where('principal_id', '=', principalId)
        .executeTakeFirst();
      if (before?.level === 'full' && body.level !== 'full') {
        // Tasks first, then rooms (lock order, Q7): the hook may end a handoff of this person.
        await lockHandoffTasks(tx, actor.workspaceId, principalId);
      }
      await tx
        .insertInto('house_grant')
        .values({
          workspace_id: actor.workspaceId,
          house_id: houseId,
          principal_id: principalId,
          level: body.level,
          is_admin: body.isAdmin,
        })
        .onConflict((oc) =>
          oc
            .columns(['house_id', 'principal_id'])
            .doUpdateSet({ level: body.level, is_admin: body.isAdmin }),
        )
        .execute();
      if (before?.level === 'full' && body.level !== 'full') {
        // A full grant reached every room without a row; the hooks re-check who still reads.
        const rooms = await tx
          .selectFrom('room')
          .select('id')
          .where('house_id', '=', houseId)
          .where('workspace_id', '=', actor.workspaceId)
          .execute();
        await runAccessLossHooks(tx, {
          workspaceId: actor.workspaceId,
          principalId,
          roomIds: rooms.map((r) => r.id),
          lostRoles: [],
        });
      }
      const principal = (await principalRefs(tx, actor.workspaceId, [principalId])).get(
        principalId,
      );
      if (!principal) throw notFound();
      return { status: 200, body: { principal, level: body.level, isAdmin: body.isAdmin } };
    },
  );
}

/**
 * `DELETE /houses/:id/grants/:principalId` (ruling 14): deletes the grant and every
 * `room_member` row of the principal in the House's rooms, private rooms included, in one
 * transaction; lost roles go to the access-loss hooks.
 */
export function revokeGrantCommand(
  db: Db,
  actor: Actor,
  houseId: string,
  principalId: string,
  commandKey: string,
): Promise<CommandOutcome<null>> {
  const authorize = async (d: Db): Promise<void> => {
    await authorizeHouse(d, actor, houseId, 'house.grants.set');
  };
  return runCommand<null>(
    db,
    {
      principalId: actor.principalId,
      commandKey,
      routeId: REVOKE_GRANT_ROUTE_ID,
      authorize,
      params: { id: houseId, principalId },
    },
    async (tx) => {
      await authorize(tx);
      const grant = await tx
        .deleteFrom('house_grant')
        .where('house_id', '=', houseId)
        .where('workspace_id', '=', actor.workspaceId)
        .where('principal_id', '=', principalId)
        .returning('principal_id')
        .executeTakeFirst();
      if (!grant) throw notFound();
      await lockHandoffTasks(tx, actor.workspaceId, principalId);
      const houseRooms = await tx
        .selectFrom('room')
        .select('id')
        .where('house_id', '=', houseId)
        .where('workspace_id', '=', actor.workspaceId)
        .execute();
      // Lock order (04): every room this revocation can touch (the orphaned rooms and the rooms
      // of the approvals the access-loss hook retires), in sorted ID order, before any write.
      await lockRooms(
        tx,
        houseRooms.map((r) => r.id),
      );
      const removed = houseRooms.length
        ? await tx
            .deleteFrom('room_member')
            .where('workspace_id', '=', actor.workspaceId)
            .where('principal_id', '=', principalId)
            .where(
              'room_id',
              'in',
              houseRooms.map((r) => r.id),
            )
            .returning(['room_id', 'roles'])
            .execute()
        : [];
      // The revoked principal no longer leads or controls anything in this House.
      const orphaned = await tx
        .selectFrom('room')
        .select(['id', 'lead_principal_id', 'controller_principal_id'])
        .where('house_id', '=', houseId)
        .where('workspace_id', '=', actor.workspaceId)
        .where((eb) =>
          eb.or([
            eb('lead_principal_id', '=', principalId),
            eb('controller_principal_id', '=', principalId),
          ]),
        )
        .orderBy('id')
        .execute();
      for (const r of orphaned) {
        const wasController = r.controller_principal_id === principalId;
        const wasLead = r.lead_principal_id === principalId;
        // Ruling 18: the earliest-added remaining user with a direct row leads; never an agent.
        const successor = wasLead
          ? await tx
              .selectFrom('room_member as m')
              .innerJoin('principal as p', (j) =>
                j
                  .onRef('p.id', '=', 'm.principal_id')
                  .onRef('p.workspace_id', '=', 'm.workspace_id'),
              )
              .select('m.principal_id')
              .where('m.room_id', '=', r.id)
              .where('m.access', '=', 'direct')
              .where('p.kind', '=', 'user')
              .where('p.status', '=', 'active')
              .where('m.principal_id', '<>', principalId)
              .orderBy('m.created_at')
              .orderBy('m.principal_id')
              .limit(1)
              .executeTakeFirst()
          : undefined;
        await tx
          .updateTable('room')
          .set({
            ...(wasLead
              ? {
                  lead_principal_id: successor?.principal_id ?? null,
                  ownership_generation: sql<number>`ownership_generation + 1`,
                }
              : {}),
            ...(wasController
              ? {
                  controller_principal_id: null,
                  control_generation: sql<number>`control_generation + 1`,
                }
              : {}),
          })
          .where('id', '=', r.id)
          .execute();
        await appendEvent(tx, {
          workspaceId: actor.workspaceId,
          roomId: r.id,
          kind: 'room.updated',
          subjectKind: 'room',
          subjectId: r.id,
          actorPrincipalId: actor.principalId,
          realPrincipalId: actor.realPrincipalId,
          payload: {
            ...(wasLead ? { lead: successor?.principal_id ?? null } : {}),
            ...(wasController ? { controller: null } : {}),
          },
        });
      }
      await removeRowsSideEffects(
        tx,
        actor,
        principalId,
        removed.map((r) => ({ roomId: r.room_id, roles: r.roles })),
        // The grant itself was access to every room of the House, with or without a row.
        houseRooms.map((r) => r.id),
      );
      return { status: 204, body: null };
    },
  );
}
