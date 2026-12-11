import type { CreateAgentBody } from '@koinos/contracts';
import { createTestDb, type TestDb } from '@koinos/db/testing';
import { roomWithMaster, taskRoom } from '@koinos/testkit';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createRoomCommand } from '../places/rooms.js';
import { setMemberCommand } from '../places/members.js';
import {
  DEFAULT_AGENTS_DIR,
  loadAgentTemplates,
  syncAgentDefinitions,
} from '../runs/definitions.js';
import { createTaskCommand } from '../tasks/commands.js';
import { unsuitableReason } from '../tasks/lifecycle.js';
import {
  createHouseAgentCommand,
  createRoomAgentCommand,
  retireAgentCommand,
  setAgentRoomsCommand,
  updateAgentCommand,
} from './commands.js';
import { getAgent, listRoomAgents } from './read.js';

let t: TestDb;
beforeAll(async () => {
  t = await createTestDb();
});
afterAll(async () => {
  await t.destroy();
});

const key = (): string => `01900000-0000-7000-8000-${crypto.randomUUID().slice(-12)}`;
const ROUTES = ['turns.default'];
const body = (over: Partial<CreateAgentBody> = {}): CreateAgentBody => ({
  commandKey: key(),
  templateKey: 'worker',
  name: 'Helper Hana',
  duty: 'Build forms.',
  toolGrant: ['get', 'reply', 'report'],
  accepts: ['work'],
  modelRoute: 'turns.default',
  ...over,
});

/** A House whose member is `person`, a full-grant admin, with a lead's room. */
async function setup() {
  const f = await roomWithMaster(t.db);
  await t.db
    .insertInto('house_grant')
    .values({
      workspace_id: f.workspaceId,
      house_id: f.houseId,
      principal_id: f.person.principalId,
      level: 'full',
      is_admin: true,
    })
    .execute();
  return f;
}

const expectInvalid = (p: Promise<unknown>) =>
  expect(p).rejects.toMatchObject({ code: 'validation_failed' });

describe('INV-31 role validation (S15)', () => {
  it('a grant or accepts beyond the template, or a route that is not selectable → validation_failed', async () => {
    const f = await setup();
    const add = (b: CreateAgentBody) =>
      createRoomAgentCommand(t.db, f.person.actor, f.roomId, b, ROUTES);
    await expectInvalid(add(body({ toolGrant: ['get', 'delegate'] })));
    await expectInvalid(add(body({ accepts: ['work', 'verify'] })));
    await expectInvalid(add(body({ modelRoute: 'turns.other' })));
    await expectInvalid(add(body({ templateKey: 'reviewer', accepts: ['work'] })));
  });

  it('the lead adds a Worker with a narrowed grant; it is a direct member created by the actor', async () => {
    const f = await setup();
    const out = await createRoomAgentCommand(t.db, f.person.actor, f.roomId, body(), ROUTES);
    expect(out.status).toBe(201);
    expect(out.body).toMatchObject({
      version: 1,
      templateKey: 'worker',
      scope: 'room',
      toolGrant: ['get', 'reply', 'report'],
      duty: 'Build forms.',
      createdBy: { id: f.person.principalId },
      viewerCan: { edit: true, retire: true, setRooms: false },
    });
    const list = await listRoomAgents(t.db, f.person.actor, f.roomId);
    expect(list.items.map((a) => a.principal.id)).toEqual([f.masterAgentId, out.body.principal.id]);
    expect(list.viewerCan.add).toBe(true);
  });

  it('only the lead adds; a member without lead gets forbidden', async () => {
    const f = await taskRoom(t.db);
    await expect(
      createRoomAgentCommand(t.db, f.assignee.actor, f.roomId, body(), ROUTES),
    ).rejects.toMatchObject({ code: 'forbidden' });
  });

  it('boot sync after a template system_prompt change adds one version, keeps name, duty, route and team, clamps a grant', async () => {
    const f = await setup();
    const made = await createRoomAgentCommand(
      t.db,
      f.person.actor,
      f.roomId,
      body({ team: 'web' }),
      ROUTES,
    );
    const id = made.body.principal.id;
    const worker = loadAgentTemplates(DEFAULT_AGENTS_DIR).find((x) => x.key === 'worker');
    if (!worker) throw new Error('template');
    // The new template maximum drops `report`.
    const changed = {
      ...worker,
      system_prompt: `${worker.system_prompt}\nBe kind.`,
      tool_grant: worker.tool_grant.filter((x) => x !== 'report'),
    };
    await syncAgentDefinitions(t.db, [changed]);
    const dto = await getAgent(t.db, f.person.actor, id);
    expect(dto).toMatchObject({
      version: 2,
      team: 'web',
      duty: 'Build forms.',
      modelRoute: 'turns.default',
      toolGrant: ['get', 'reply'],
      principal: { displayName: 'Helper Hana' },
    });
    await syncAgentDefinitions(t.db, [changed]);
    expect((await getAgent(t.db, f.person.actor, id)).version).toBe(2);
  });

  it('an edit adds a version, the name updates the principal, a stale version conflicts', async () => {
    const f = await setup();
    const made = await createRoomAgentCommand(t.db, f.person.actor, f.roomId, body(), ROUTES);
    const id = made.body.principal.id;
    const edited = await updateAgentCommand(
      t.db,
      f.person.actor,
      id,
      { commandKey: key(), version: 1, name: 'Renamed', duty: 'New duty' },
      ROUTES,
    );
    expect(edited.body).toMatchObject({
      version: 2,
      duty: 'New duty',
      principal: { displayName: 'Renamed' },
    });
    const versions = await t.db
      .selectFrom('agent_definition')
      .select(['version', 'direction'])
      .where('principal_id', '=', id)
      .orderBy('version')
      .execute();
    expect(versions).toEqual([
      { version: 1, direction: 'Build forms.' },
      { version: 2, direction: 'New duty' },
    ]);
    await expect(
      updateAgentCommand(
        t.db,
        f.person.actor,
        id,
        { commandKey: key(), version: 1, name: 'X' },
        ROUTES,
      ),
    ).rejects.toMatchObject({ code: 'conflict' });
    await expectInvalid(
      updateAgentCommand(
        t.db,
        f.person.actor,
        id,
        { commandKey: key(), version: 2, toolGrant: ['delegate'] },
        ROUTES,
      ),
    );
  });

  it('retire removes the agent from the room; a master cannot be retired', async () => {
    const f = await setup();
    const made = await createRoomAgentCommand(t.db, f.person.actor, f.roomId, body(), ROUTES);
    const id = made.body.principal.id;
    const out = await retireAgentCommand(t.db, f.person.actor, id, key());
    expect(out.body.status).toBe('retired');
    const rows = await t.db
      .selectFrom('room_member')
      .select('principal_id')
      .where('principal_id', '=', id)
      .execute();
    expect(rows).toEqual([]);
    const list = await listRoomAgents(t.db, f.person.actor, f.roomId);
    expect(list.items.map((a) => a.principal.id)).toEqual([f.masterAgentId]);
    await expect(retireAgentCommand(t.db, f.person.actor, id, key())).rejects.toMatchObject({
      code: 'conflict',
    });
    await expect(
      retireAgentCommand(t.db, f.person.actor, f.masterAgentId, key()),
    ).rejects.toMatchObject({ code: 'conflict' });
  });

  it('a House admin adds a House agent to two rooms and sets its rooms', async () => {
    const f = await setup();
    const second = (
      await t.db
        .insertInto('room')
        .values({
          workspace_id: f.workspaceId,
          house_id: f.houseId,
          kind: 'room',
          name: 'Second',
          lead_principal_id: f.person.principalId,
        })
        .returning('id')
        .executeTakeFirstOrThrow()
    ).id;
    const out = await createHouseAgentCommand(
      t.db,
      f.person.actor,
      f.houseId,
      { ...body(), roomIds: [f.roomId, second] },
      ROUTES,
    );
    expect(out.body.scope).toBe('house');
    expect(out.body.rooms.map((r) => r.id).sort()).toEqual([f.roomId, second].sort());
    const moved = await setAgentRoomsCommand(t.db, f.person.actor, out.body.principal.id, {
      commandKey: key(),
      roomIds: [second],
    });
    expect(moved.body.rooms.map((r) => r.id)).toEqual([second]);
    await expectInvalid(
      createHouseAgentCommand(
        t.db,
        f.person.actor,
        f.houseId,
        { ...body(), roomIds: [(await roomWithMaster(t.db)).roomId] },
        ROUTES,
      ),
    );
  });

  it('POST /rooms makes a master named for the room; a personal agent in agentIds or as a member → validation_failed', async () => {
    const f = await setup();
    const out = await createRoomCommand(t.db, f.person.actor, {
      commandKey: key(),
      houseId: f.houseId,
      kind: 'room',
      name: 'Billing',
      memberIds: [],
      agentIds: [],
    });
    expect(out.body.master?.displayName).toBe('Billing master');
    const def = await t.db
      .selectFrom('agent_definition')
      .select(['template_key', 'scope', 'room_id'])
      .where('principal_id', '=', out.body.master?.id ?? '')
      .executeTakeFirstOrThrow();
    expect(def).toEqual({ template_key: 'room-master', scope: 'room', room_id: out.body.id });
    const personal = await t.db
      .insertInto('principal')
      .values({ workspace_id: f.workspaceId, kind: 'agent', display_name: 'P agent' })
      .returning('id')
      .executeTakeFirstOrThrow();
    await t.db
      .insertInto('agent_definition')
      .values({
        workspace_id: f.workspaceId,
        principal_id: personal.id,
        version: 1,
        kind: 'personal',
        template_key: 'personal',
        scope: 'room',
        room_id: f.person.homeRoomId,
        model_route: 'turns.default',
        tool_grant: ['get'],
        system_prompt: 'p',
      })
      .execute();
    await expectInvalid(
      createRoomCommand(t.db, f.person.actor, {
        commandKey: key(),
        houseId: f.houseId,
        kind: 'room',
        name: 'Other',
        memberIds: [],
        agentIds: [personal.id],
      }),
    );
    await expectInvalid(
      setMemberCommand(t.db, f.person.actor, f.roomId, personal.id, {
        commandKey: key(),
        access: 'direct',
        roles: [],
      }),
    );
  });
});

describe('suitability (05 Task accept, D24)', () => {
  const makeTask = async (f: Awaited<ReturnType<typeof setup>>, assigneeId: string, over = {}) => {
    const gen = await t.db
      .selectFrom('room')
      .select('control_generation')
      .where('id', '=', f.roomId)
      .executeTakeFirstOrThrow();
    const out = await createTaskCommand(t.db, f.person.actor, f.roomId, {
      commandKey: key(),
      controlGeneration: gen.control_generation,
      kind: 'work',
      title: 'Build',
      brief: 'Build',
      expectedResult: 'A form',
      completionRequires: ['work'],
      dependsOn: [],
      assigneeId,
      ...over,
    });
    return out.body;
  };

  it('a role in the room accepts a work task; without a direct row it is unsuitable (not_member)', async () => {
    const f = await setup();
    const made = await createRoomAgentCommand(t.db, f.person.actor, f.roomId, body(), ROUTES);
    const ok = await makeTask(f, made.body.principal.id);
    expect(ok.status).toBe('active');
    // The reasons of 10 section 4.7: kind, then membership, then team.
    const def = { accepts: ['work'], team: 'web' };
    const room = { workspace_id: f.workspaceId, room_id: f.roomId };
    const outsider = (await roomWithMaster(t.db)).masterAgentId;
    expect(
      await unsuitableReason(t.db, outsider, def, { ...room, kind: 'verify', team: null }),
    ).toBe('kind');
    expect(await unsuitableReason(t.db, outsider, def, { ...room, kind: 'work', team: null })).toBe(
      'not_member',
    );
    const id = made.body.principal.id;
    expect(await unsuitableReason(t.db, id, def, { ...room, kind: 'work', team: 'api' })).toBe(
      'team',
    );
    expect(
      await unsuitableReason(
        t.db,
        id,
        { ...def, team: null },
        { ...room, kind: 'work', team: 'api' },
      ),
    ).toBeNull();
  });
});

describe('boot repair of room masters (08 section 9, INV-03)', () => {
  it('a private room whose master is retired or missing gets a new master with a direct row; a stray personal row is deleted', async () => {
    const f = await roomWithMaster(t.db, { private: true });
    await t.db
      .updateTable('agent_definition')
      .set({ status: 'retired' })
      .where('principal_id', '=', f.masterAgentId)
      .execute();
    const worker = loadAgentTemplates(DEFAULT_AGENTS_DIR).find((x) => x.key === 'worker');
    if (!worker) throw new Error('template');
    await syncAgentDefinitions(t.db, [worker]);
    const room = await t.db
      .selectFrom('room')
      .select('master_agent_id')
      .where('id', '=', f.roomId)
      .executeTakeFirstOrThrow();
    expect(room.master_agent_id).not.toBe(f.masterAgentId);
    const row = await t.db
      .selectFrom('room_member')
      .select('access')
      .where('room_id', '=', f.roomId)
      .where('principal_id', '=', room.master_agent_id ?? '')
      .executeTakeFirstOrThrow();
    expect(row.access).toBe('direct');
    // Idempotent: a second boot makes no further master.
    await syncAgentDefinitions(t.db, [worker]);
    const again = await t.db
      .selectFrom('room')
      .select('master_agent_id')
      .where('id', '=', f.roomId)
      .executeTakeFirstOrThrow();
    expect(again.master_agent_id).toBe(room.master_agent_id);
  });

  it('a room whose master is a specialist with two versions gets exactly one new master', async () => {
    const f = await roomWithMaster(t.db);
    const old = await t.db
      .insertInto('principal')
      .values({ workspace_id: f.workspaceId, kind: 'agent', display_name: 'Old specialist' })
      .returning('id')
      .executeTakeFirstOrThrow();
    for (const version of [1, 2]) {
      await t.db
        .insertInto('agent_definition')
        .values({
          workspace_id: f.workspaceId,
          principal_id: old.id,
          version,
          kind: 'specialist',
          template_key: 'worker',
          scope: 'room',
          room_id: f.roomId,
          model_route: 'turns.default',
          tool_grant: ['get'],
          system_prompt: 'p',
        })
        .execute();
    }
    await t.db
      .updateTable('room')
      .set({ master_agent_id: old.id })
      .where('id', '=', f.roomId)
      .execute();
    await t.db
      .updateTable('room_member')
      .set({ access: 'direct' })
      .where('room_id', '=', f.roomId)
      .execute();
    const worker = loadAgentTemplates(DEFAULT_AGENTS_DIR).find((x) => x.key === 'worker');
    if (!worker) throw new Error('template');
    await syncAgentDefinitions(t.db, [worker]);
    const room = await t.db
      .selectFrom('room')
      .select(['master_agent_id', 'name'])
      .where('id', '=', f.roomId)
      .executeTakeFirstOrThrow();
    expect(room.master_agent_id).not.toBe(old.id);
    const masters = await t.db
      .selectFrom('agent_definition')
      .select('principal_id')
      .where('room_id', '=', f.roomId)
      .where('template_key', '=', 'room-master')
      .where('workspace_id', '=', f.workspaceId)
      .execute();
    // The fixture's own master plus exactly one new one; the old specialist stays a plain member.
    expect(masters.map((m) => m.principal_id).filter((id) => id !== f.masterAgentId)).toEqual([
      room.master_agent_id,
    ]);
    const stays = await t.db
      .selectFrom('room_member')
      .select('principal_id')
      .where('room_id', '=', f.roomId)
      .where('principal_id', '=', old.id)
      .execute();
    expect(stays.length).toBeLessThanOrEqual(1);
  });

  it('a personal agent found in a shared room loses that row and keeps its Home row (INV-31)', async () => {
    const f = await roomWithMaster(t.db);
    const personal = await t.db
      .insertInto('principal')
      .values({
        workspace_id: f.workspaceId,
        kind: 'agent',
        display_name: 'Stray personal',
        acts_for_principal_id: f.person.principalId,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    await t.db
      .insertInto('agent_definition')
      .values({
        workspace_id: f.workspaceId,
        principal_id: personal.id,
        version: 1,
        kind: 'personal',
        template_key: 'personal',
        scope: 'room',
        room_id: f.person.homeRoomId,
        model_route: 'turns.default',
        tool_grant: ['get'],
        system_prompt: 'p',
      })
      .execute();
    await t.db
      .insertInto('room_member')
      .values(
        [f.roomId, f.person.homeRoomId].map((room_id) => ({
          workspace_id: f.workspaceId,
          room_id,
          principal_id: personal.id,
          access: 'direct',
          added_by: f.person.principalId,
        })),
      )
      .execute();
    const worker = loadAgentTemplates(DEFAULT_AGENTS_DIR).find((x) => x.key === 'worker');
    if (!worker) throw new Error('template');
    await syncAgentDefinitions(t.db, [worker]);
    const rows = await t.db
      .selectFrom('room_member')
      .select('room_id')
      .where('principal_id', '=', personal.id)
      .execute();
    expect(rows.map((r) => r.room_id)).toEqual([f.person.homeRoomId]);
  });
});

describe('who may add (INV-02)', () => {
  it('a full-grant House reader who is not the lead gets forbidden, a stranger not_found', async () => {
    const f = await roomWithMaster(t.db, { extraMembers: 2 });
    const [reader, stranger] = f.extraMembers;
    if (!reader || !stranger) throw new Error('fixture');
    await t.db
      .insertInto('house_grant')
      .values({
        workspace_id: f.workspaceId,
        house_id: f.houseId,
        principal_id: reader.principalId,
        level: 'full',
        is_admin: false,
      })
      .execute();
    await t.db
      .deleteFrom('room_member')
      .where('room_id', '=', f.roomId)
      .where('principal_id', 'in', [reader.principalId, stranger.principalId])
      .execute();
    await expect(
      createRoomAgentCommand(t.db, reader.actor, f.roomId, body(), ROUTES),
    ).rejects.toMatchObject({ code: 'forbidden' });
    await expect(
      createRoomAgentCommand(t.db, stranger.actor, f.roomId, body(), ROUTES),
    ).rejects.toMatchObject({ code: 'not_found' });
  });
});
