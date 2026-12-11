import type { Db, Tx } from '@koinos/db';
import type { Actor } from '../authz/actor.js';
import { runCommand, type CommandOutcome } from '../commands/receipts.js';
import { approveRevisionTx, proposeDecisionTx } from '../decisions/index.js';
import { KoinosError } from '../errors.js';
import { appendEvent } from '../feed/append.js';
import { createHome } from '../places/homes.js';
import { getSystemPrincipalId } from '../places/workspaces.js';
import { createAgentFromTemplate, createRoomMaster } from '../runs/definitions.js';
import { assertSetupCaller } from './access.js';
import type { DemoSeed } from '@koinos/contracts';
import { loadDemoSeed } from './seed-config.js';

export const DEMO_SETUP_ROUTE_ID = 'POST /demo/setup';

export interface DemoSetupInput {
  commandKey: string;
  issueKey: string;
  /** `KOINOS_DEMO_MODE_ALLOWED`. */
  envAllowed: boolean;
  seed?: DemoSeed;
  /** Test seam: runs inside the transaction after the personas exist; a throw rolls everything back. */
  afterPersonas?: () => Promise<void>;
}

export interface DemoSetupResult {
  houseId: string;
}

/** The one message setup posts, as the system principal "Koinos" (S13 ruling 11). */
export const demoSetupMessage = (issueKey: string): string => `Demo set up for ${issueKey}`;

/**
 * Turns an empty workspace into the demo workspace, once, in one transaction (DN-14, INV-29):
 * lock the workspace row, refuse (`conflict`) when demo mode is already on or any House exists,
 * set `demo_mode`, then the personas with their Homes, the House with its grants, the rooms with
 * their agents, members and roles, the seeded decisions and one system message. Events are
 * written as the real caller. Nothing here is undone later: the schema refuses `demo_mode = false`
 * once personas exist.
 */
export function setupDemo(
  db: Db,
  actor: Actor,
  input: DemoSetupInput,
): Promise<CommandOutcome<DemoSetupResult>> {
  const seed = input.seed ?? loadDemoSeed();
  return runCommand<DemoSetupResult>(
    db,
    {
      principalId: actor.principalId,
      commandKey: input.commandKey,
      routeId: DEMO_SETUP_ROUTE_ID,
      body: { issueKey: input.issueKey },
      authorize: (d) => assertSetupCaller(d, actor, input.envAllowed),
    },
    async (tx) => ({ status: 201, body: await seedWorkspace(tx, actor, input, seed) }),
  );
}

async function seedWorkspace(
  tx: Tx,
  actor: Actor,
  input: DemoSetupInput,
  seed: DemoSeed,
): Promise<DemoSetupResult> {
  const ws = actor.workspaceId;
  const workspace = await tx
    .selectFrom('workspace')
    .select('demo_mode')
    .where('id', '=', ws)
    .forUpdate()
    .executeTakeFirst();
  if (!workspace) throw new KoinosError('not_found', 'Not found');
  const house = await tx
    .selectFrom('house')
    .select('id')
    .where('workspace_id', '=', ws)
    .limit(1)
    .executeTakeFirst();
  if (workspace.demo_mode || house) {
    throw new KoinosError(
      'conflict',
      'This workspace already has a House; demo setup is for an empty one',
      {
        current: { state: workspace.demo_mode ? 'demo' : 'has_house' },
      },
    );
  }
  await tx.updateTable('workspace').set({ demo_mode: true }).where('id', '=', ws).execute();

  // The caller plays the seed's `caller` key; personas are simulated principals (the FK needs demo_mode).
  const people = new Map<string, string>([[seed.caller.key, actor.principalId]]);
  for (const p of seed.personas) {
    const row = await tx
      .insertInto('principal')
      .values({ workspace_id: ws, kind: 'user', display_name: p.display_name, simulated: true })
      .returning('id')
      .executeTakeFirstOrThrow();
    await createHome(tx, { workspaceId: ws, ownerPrincipalId: row.id });
    people.set(p.key, row.id);
  }
  await input.afterPersonas?.();
  const person = (key: string): string => {
    const id = people.get(key);
    if (!id) throw new KoinosError('internal', `Seed names an unknown person ${key}`);
    return id;
  };

  const houseRow = await tx
    .insertInto('house')
    .values({ workspace_id: ws, name: seed.house })
    .returning('id')
    .executeTakeFirstOrThrow();
  const grants = [
    { key: seed.caller.key, ...seed.caller.grant },
    ...seed.personas.map((p) => ({ key: p.key, ...p.grant })),
  ];
  await tx
    .insertInto('house_grant')
    .values(
      grants.map((g) => ({
        workspace_id: ws,
        house_id: houseRow.id,
        principal_id: person(g.key),
        level: g.level,
        is_admin: g.is_admin,
      })),
    )
    .execute();

  const systemId = await getSystemPrincipalId(tx, ws);
  const roomIds = new Map<string, string>();
  const masterIds = new Map<string, string>();
  const specialistIds = new Map<string, string>();
  for (const r of seed.rooms) {
    // The Frontend, Backend and QA agents are agent roles of the House (V1-50, D24), made by the system principal.
    const specialist = await createAgentFromTemplate(tx, {
      workspaceId: ws,
      templateKey: r.specialist.template,
      place: { scope: 'house', houseId: houseRow.id },
      createdBy: systemId,
      team: r.specialist.team,
      displayName: r.specialist.display_name,
      duty: r.specialist.duty,
    });
    const room = await tx
      .insertInto('room')
      .values({
        workspace_id: ws,
        house_id: houseRow.id,
        kind: r.kind,
        name: r.name,
        lead_principal_id: r.lead ? person(r.lead) : null,
        judgments_enabled: r.judgments_enabled,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    const master = {
      principalId: await createRoomMaster(tx, {
        workspaceId: ws,
        roomId: room.id,
        roomName: r.name,
        addedBy: actor.principalId,
        name: r.master,
      }),
    };
    // 04: members hold a full or explicit grant. The room's agents hold the narrowest one (explicit), which
    // makes them readers of house-scope decision heads (#37 ruling 3: grant holders plus room readers).
    await tx
      .insertInto('house_grant')
      .values(
        [master.principalId, specialist.principalId].map((principalId) => ({
          workspace_id: ws,
          house_id: houseRow.id,
          principal_id: principalId,
          level: 'explicit' as const,
          is_admin: false,
        })),
      )
      .execute();
    roomIds.set(r.key, room.id);
    masterIds.set(r.key, master.principalId);
    specialistIds.set(r.key, specialist.principalId);
    const rows = new Map<string, { roles: string[]; access: 'direct' | 'ask_only' }>(
      r.members.map((m) => [person(m.who), { roles: [...m.roles], access: m.access }]),
    );
    if (r.lead && !rows.has(person(r.lead)))
      rows.set(person(r.lead), { roles: [], access: 'direct' });
    await tx
      .insertInto('room_member')
      .values([
        ...[...rows].map(([principalId, { roles, access }]) => ({
          workspace_id: ws,
          room_id: room.id,
          principal_id: principalId,
          access,
          roles,
          added_by: actor.principalId,
        })),
        ...[specialist.principalId].map((principalId) => ({
          workspace_id: ws,
          room_id: room.id,
          principal_id: principalId,
          access: 'direct' as const,
          roles: [] as string[],
          added_by: actor.principalId,
        })),
      ])
      .execute();
    await appendEvent(tx, {
      workspaceId: ws,
      roomId: room.id,
      kind: 'room.created',
      subjectKind: 'room',
      subjectId: room.id,
      actorPrincipalId: actor.principalId,
      realPrincipalId: actor.realPrincipalId,
      payload: { roomId: room.id, kind: r.kind, name: r.name },
    });
  }

  // A room master that may ask another room is an ask-only member of it (INV-04: the agent needs room.ask too).
  for (const r of seed.rooms) {
    for (const from of r.ask_from) {
      const asker = masterIds.get(from);
      const target = roomIds.get(r.key);
      if (!asker || !target)
        throw new KoinosError('internal', `Seed names an unknown room ${from}`);
      await tx
        .insertInto('room_member')
        .values({
          workspace_id: ws,
          room_id: target,
          principal_id: asker,
          access: 'ask_only',
          roles: [],
          added_by: actor.principalId,
        })
        .execute();
    }
  }

  // A specialist that works in other rooms is a direct member there (it must read a room to take a task of it).
  for (const r of seed.rooms) {
    for (const into of r.specialist_in) {
      const agent = specialistIds.get(r.key);
      const target = roomIds.get(into);
      if (!agent || !target)
        throw new KoinosError('internal', `Seed names an unknown room ${into}`);
      await tx
        .insertInto('room_member')
        .values({
          workspace_id: ws,
          room_id: target,
          principal_id: agent,
          access: 'direct',
          roles: [],
          added_by: actor.principalId,
        })
        .execute();
    }
  }

  // Decisions go through core/decisions as the persona, with the real caller on the record (INV-29).
  for (const d of seed.decisions) {
    const roomId = roomIds.get(d.room);
    if (!roomId) throw new KoinosError('internal', `Seed names an unknown room ${d.room}`);
    const by: Actor = { ...actor, principalId: person(d.by), isAdmin: false };
    let head = 0;
    for (const rev of d.revisions) {
      const proposed = await proposeDecisionTx(tx, by, roomId, {
        key: d.key,
        value: rev.value,
        rationale: rev.rationale,
        releaseScope: d.release_scope,
        sourceMessageIds: [],
        expectedHeadRevNo: head,
      });
      if (rev.approve) {
        await approveRevisionTx(tx, by, proposed.id, { expectedHeadRevNo: head });
        head = proposed.revNo;
      }
    }
  }

  await postSetupMessage(tx, actor, roomIds.get(seed.rooms[0]?.key ?? ''), input.issueKey);
  return { houseId: houseRow.id };
}

/** One message from "Koinos" in the first room; the caller is the real principal. */
async function postSetupMessage(
  tx: Tx,
  actor: Actor,
  roomId: string | undefined,
  issueKey: string,
): Promise<void> {
  if (!roomId) return;
  const system = await getSystemPrincipalId(tx, actor.workspaceId);
  const messageId = crypto.randomUUID();
  const event = await appendEvent(tx, {
    workspaceId: actor.workspaceId,
    roomId,
    kind: 'message.created',
    subjectKind: 'message',
    subjectId: messageId,
    actorPrincipalId: system,
    realPrincipalId: actor.realPrincipalId,
    payload: { messageId },
  });
  await tx
    .insertInto('message')
    .values({
      id: messageId,
      workspace_id: actor.workspaceId,
      room_id: roomId,
      seq: event.seq,
      author_principal_id: system,
      real_principal_id: actor.realPrincipalId,
      body: demoSetupMessage(issueKey),
      addressed_ids: [],
    })
    .execute();
}
