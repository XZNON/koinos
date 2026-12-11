import { createTestDb, type TestDb } from '@koinos/db/testing';
import { memberWithHome } from '@koinos/testkit';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Actor } from '../authz/actor.js';
import { roomAccessOf } from '../authz/readers.js';
import { KoinosError } from '../errors.js';
import { createStandaloneWorkspace } from '../places/workspaces.js';
import { loadActor } from '../places/principals.js';
import { loadDemoSeed } from './seed-config.js';
import { demoSetupMessage, setupDemo } from './setup.js';

let t: TestDb;
beforeAll(async () => {
  t = await createTestDb();
});
afterAll(async () => {
  await t.destroy();
});

/** An empty standalone workspace with its system principal and one admin (the caller, "Asha"). */
async function emptyWorkspace(isAdmin = true): Promise<{ workspaceId: string; actor: Actor }> {
  const { workspaceId } = await createStandaloneWorkspace(t.db, `demo-${crypto.randomUUID()}`);
  const asha = await memberWithHome(t.db, { workspaceId, isAdmin, displayName: 'Asha' });
  return { workspaceId, actor: await loadActor(t.db, asha.principalId) };
}

const key = (): string => `k-${crypto.randomUUID()}`;
const input = (extra: Partial<Parameters<typeof setupDemo>[2]> = {}) => ({
  commandKey: key(),
  issueKey: 'CKO-1',
  envAllowed: true,
  ...extra,
});

const roomsOf = async (workspaceId: string) =>
  Object.fromEntries(
    (
      await t.db
        .selectFrom('room')
        .select(['id', 'name', 'kind', 'judgments_enabled', 'lead_principal_id'])
        .where('workspace_id', '=', workspaceId)
        .where('kind', '<>', 'home')
        .execute()
    ).map((r) => [r.name, r]),
  );

const principalNamed = async (workspaceId: string, name: string) =>
  t.db
    .selectFrom('principal')
    .selectAll()
    .where('workspace_id', '=', workspaceId)
    .where('display_name', '=', name)
    .executeTakeFirstOrThrow();

const rolesIn = async (roomId: string, principalId: string) =>
  (
    await t.db
      .selectFrom('room_member')
      .select('roles')
      .where('room_id', '=', roomId)
      .where('principal_id', '=', principalId)
      .executeTakeFirst()
  )?.roles;

describe('DN-14 demo setup', () => {
  it('DN-14 seeds the House, rooms, personas, role map, agents and judgments exactly as ruled', async () => {
    const { workspaceId, actor } = await emptyWorkspace();
    const out = await setupDemo(t.db, actor, input());
    expect(out.status).toBe(201);

    const ws = await t.db
      .selectFrom('workspace')
      .select('demo_mode')
      .where('id', '=', workspaceId)
      .executeTakeFirstOrThrow();
    expect(ws.demo_mode).toBe(true);
    const house = await t.db
      .selectFrom('house')
      .select(['id', 'name'])
      .where('workspace_id', '=', workspaceId)
      .executeTakeFirstOrThrow();
    expect(house).toEqual({ id: out.body.houseId, name: 'Checkout' });

    const rooms = await roomsOf(workspaceId);
    expect(Object.keys(rooms).sort()).toEqual(['Backend', 'Frontend', 'QA']);
    expect(rooms.Backend?.kind).toBe('private');
    expect(rooms.Frontend?.kind).toBe('room');
    expect(rooms.QA?.kind).toBe('room');
    for (const r of Object.values(rooms)) expect(r.judgments_enabled).toBe(true);

    const ben = await principalNamed(workspaceId, 'Ben');
    const casey = await principalNamed(workspaceId, 'Casey');
    for (const p of [ben, casey]) {
      expect(p).toMatchObject({
        kind: 'user',
        simulated: true,
        is_admin: false,
        user_account_id: null,
        atlassian_account_id: null,
      });
      const home = await t.db
        .selectFrom('room')
        .select('id')
        .where('kind', '=', 'home')
        .where('owner_principal_id', '=', p.id)
        .executeTakeFirst();
      expect(home).toBeDefined();
    }

    const grants = await t.db
      .selectFrom('house_grant')
      .select(['principal_id', 'level', 'is_admin'])
      .where('house_id', '=', house.id)
      .execute();
    const grantOf = (id: string) => grants.find((g) => g.principal_id === id);
    expect(grantOf(actor.principalId)).toMatchObject({ level: 'full', is_admin: true });
    expect(grantOf(ben.id)).toMatchObject({ level: 'explicit', is_admin: false });
    expect(grantOf(casey.id)).toMatchObject({ level: 'explicit', is_admin: false });

    const fe = rooms.Frontend?.id as string;
    const be = rooms.Backend?.id as string;
    const qa = rooms.QA?.id as string;
    expect(rooms.Frontend?.lead_principal_id).toBe(actor.principalId);
    expect(rooms.Backend?.lead_principal_id).toBe(ben.id);
    expect(await rolesIn(fe, actor.principalId)).toEqual(['publisher']);
    expect(await rolesIn(fe, ben.id)).toEqual(['editor']);
    expect(await rolesIn(fe, casey.id)).toEqual(['backup_reviewer']);
    expect([...((await rolesIn(be, ben.id)) ?? [])].sort()).toEqual([
      'decision_authority',
      'disclosure_owner',
    ]);
    // Asha may ask Backend (ask-only row, no roles), the seed's step-4 access; Casey has no row.
    expect(await rolesIn(be, actor.principalId)).toEqual([]);
    expect(await rolesIn(be, casey.id)).toBeUndefined();
    expect(await rolesIn(qa, actor.principalId)).toEqual([]);

    const agents = await t.db
      .selectFrom('principal as p')
      .innerJoin('agent_definition as d', 'd.principal_id', 'p.id')
      .select(['p.display_name', 'd.kind', 'd.team'])
      .where('p.workspace_id', '=', workspaceId)
      .orderBy('p.display_name')
      .execute();
    expect(agents.map((a) => a.display_name)).toEqual([
      'Backend master',
      'Backend specialist',
      'Frontend master',
      'Frontend specialist',
      'QA agent',
      'QA master',
    ]);
  });

  it('INV-03 seeded access: Ben sees Backend, the caller does not, Casey sees Frontend only', async () => {
    const { workspaceId, actor } = await emptyWorkspace();
    await setupDemo(t.db, actor, input());
    const rooms = await roomsOf(workspaceId);
    const ben = await principalNamed(workspaceId, 'Ben');
    const casey = await principalNamed(workspaceId, 'Casey');
    const sees = async (principalId: string, name: string) =>
      (await roomAccessOf(t.db, workspaceId, principalId, rooms[name]?.id as string)).access !==
      null;
    expect(await sees(ben.id, 'Backend')).toBe(true);
    // The caller may ask Backend but never read it (INV-04): ask-only, not direct.
    expect(
      (await roomAccessOf(t.db, workspaceId, actor.principalId, rooms.Backend?.id as string))
        .access,
    ).toBe('ask_only');
    expect(await sees(casey.id, 'Frontend')).toBe(true);
    expect(await sees(casey.id, 'Backend')).toBe(false);
    expect(await sees(actor.principalId, 'Frontend')).toBe(true);
    expect(await sees(actor.principalId, 'QA')).toBe(true);
  });

  it('DN-14 decisions go through core/decisions: Retry rule v1 approved, v2 proposed, heads right', async () => {
    const { workspaceId, actor } = await emptyWorkspace();
    await setupDemo(t.db, actor, input());
    const be = (await roomsOf(workspaceId)).Backend?.id as string;
    const decision = await t.db
      .selectFrom('decision')
      .select(['id', 'key', 'head_rev_no'])
      .where('room_id', '=', be)
      .executeTakeFirstOrThrow();
    expect(decision).toMatchObject({ key: 'retry-rule', head_rev_no: 1 });
    const revs = await t.db
      .selectFrom('decision_revision')
      .select(['rev_no', 'status', 'proposed_by', 'decided_by'])
      .where('decision_id', '=', decision.id)
      .orderBy('rev_no')
      .execute();
    const ben = await principalNamed(workspaceId, 'Ben');
    expect(revs).toEqual([
      { rev_no: 1, status: 'approved', proposed_by: ben.id, decided_by: ben.id },
      { rev_no: 2, status: 'proposed', proposed_by: ben.id, decided_by: null },
    ]);
    const kinds = await t.db
      .selectFrom('event')
      .select(['kind', 'actor_principal_id', 'real_principal_id'])
      .where('room_id', '=', be)
      .where('kind', 'like', 'decision_revision.%')
      .execute();
    expect(kinds.length).toBeGreaterThanOrEqual(3);
    // INV-29: every persona write records the real admin.
    for (const e of kinds) {
      expect(e.actor_principal_id).toBe(ben.id);
      expect(e.real_principal_id).toBe(actor.principalId);
    }
  });

  it('DN-14 posts exactly one system message and never invents activity', async () => {
    const { workspaceId, actor } = await emptyWorkspace();
    await setupDemo(t.db, actor, input({ issueKey: 'CKO-7' }));
    const msgs = await t.db
      .selectFrom('message as m')
      .innerJoin('principal as a', 'a.id', 'm.author_principal_id')
      .select(['m.body', 'a.kind', 'a.display_name', 'm.real_principal_id'])
      .where('m.workspace_id', '=', workspaceId)
      .execute();
    expect(msgs).toEqual([
      {
        body: demoSetupMessage('CKO-7'),
        kind: 'system',
        display_name: 'Koinos',
        real_principal_id: actor.principalId,
      },
    ]);
    expect(demoSetupMessage('CKO-7')).toBe('Demo set up for CKO-7');
    for (const table of ['task', 'artifact', 'action', 'run', 'job'] as const) {
      const n = await t.db
        .selectFrom(table)
        .select('id')
        .where('workspace_id', '=', workspaceId)
        .execute();
      expect(n, table).toHaveLength(0);
    }
  });

  it('INV-29 every event of a simulated actor names the non-simulated admin as real principal', async () => {
    const { workspaceId, actor } = await emptyWorkspace();
    await setupDemo(t.db, actor, input());
    const bad = await t.db
      .selectFrom('event as e')
      .innerJoin('principal as a', 'a.id', 'e.actor_principal_id')
      .innerJoin('principal as r', 'r.id', 'e.real_principal_id')
      .select('e.id')
      .where('e.workspace_id', '=', workspaceId)
      .where('a.simulated', '=', true)
      .where((eb) => eb.or([eb('r.simulated', '=', true), eb('r.is_admin', '=', false)]))
      .execute();
    expect(bad).toHaveLength(0);
  });

  it('DN-14 a second setup with a new key is 409, the same key replays the same 201, and nothing unsets demo_mode', async () => {
    const { workspaceId, actor } = await emptyWorkspace();
    const first = input();
    const a = await setupDemo(t.db, actor, first);
    const replay = await setupDemo(t.db, actor, first);
    expect(replay).toMatchObject({ status: 201, replayed: true, body: a.body });
    await expect(setupDemo(t.db, actor, input())).rejects.toMatchObject({ code: 'conflict' });
    await expect(
      t.db
        .updateTable('workspace')
        .set({ demo_mode: false })
        .where('id', '=', workspaceId)
        .execute(),
    ).rejects.toThrow();
  });

  it('DN-14 a workspace with a House is 409 and nothing is written', async () => {
    const { workspaceId, actor } = await emptyWorkspace();
    await t.db
      .insertInto('house')
      .values({ workspace_id: workspaceId, name: 'Existing' })
      .execute();
    await expect(setupDemo(t.db, actor, input())).rejects.toMatchObject({ code: 'conflict' });
    const ws = await t.db
      .selectFrom('workspace')
      .select('demo_mode')
      .where('id', '=', workspaceId)
      .executeTakeFirstOrThrow();
    expect(ws.demo_mode).toBe(false);
    expect(await roomsOf(workspaceId)).toEqual({});
    const people = await t.db
      .selectFrom('principal')
      .select('id')
      .where('workspace_id', '=', workspaceId)
      .where('simulated', '=', true)
      .execute();
    expect(people).toHaveLength(0);
  });

  it('DN-14 setup is atomic: a failure after the personas rolls back everything, and a retry succeeds', async () => {
    const { workspaceId, actor } = await emptyWorkspace();
    await expect(
      setupDemo(
        t.db,
        actor,
        input({
          afterPersonas: () => Promise.reject(new KoinosError('internal', 'injected failure')),
        }),
      ),
    ).rejects.toMatchObject({ message: 'injected failure' });
    const count = async (table: 'principal' | 'room' | 'house' | 'message' | 'event') =>
      (await t.db.selectFrom(table).select('id').where('workspace_id', '=', workspaceId).execute())
        .length;
    // The admin and the system principal, the admin's Home: nothing of the seed.
    expect(await count('principal')).toBe(2);
    expect(await count('room')).toBe(1);
    expect(await count('house')).toBe(0);
    expect(await count('message')).toBe(0);
    expect(await count('event')).toBe(0);
    const ws = await t.db
      .selectFrom('workspace')
      .select('demo_mode')
      .where('id', '=', workspaceId)
      .executeTakeFirstOrThrow();
    expect(ws.demo_mode).toBe(false);
    expect((await setupDemo(t.db, actor, input())).status).toBe(201);
  });

  it('DN-14 two concurrent setups: exactly one 201, the other conflict', async () => {
    const { actor } = await emptyWorkspace();
    const results = await Promise.allSettled([
      setupDemo(t.db, actor, input()),
      setupDemo(t.db, actor, input()),
    ]);
    const ok = results.filter((r) => r.status === 'fulfilled');
    const failed = results.filter((r) => r.status === 'rejected');
    expect(ok).toHaveLength(1);
    expect(failed).toHaveLength(1);
    expect((failed[0] as PromiseRejectedResult).reason).toMatchObject({ code: 'conflict' });
  });

  it('INV-29 setup is 404 for env off, a non-admin, a persona and a simulated principal', async () => {
    const { actor } = await emptyWorkspace();
    await expect(setupDemo(t.db, actor, input({ envAllowed: false }))).rejects.toMatchObject({
      code: 'not_found',
    });
    const plain = await emptyWorkspace(false);
    await expect(setupDemo(t.db, plain.actor, input())).rejects.toMatchObject({
      code: 'not_found',
    });
    await expect(
      setupDemo(t.db, { ...actor, principalId: crypto.randomUUID() }, input()),
    ).rejects.toMatchObject({ code: 'not_found' });
  });
});

describe('DN-14 seed config', () => {
  it('config/demo/checkout.yaml parses; personas carry no email or account fields', () => {
    const seed = loadDemoSeed();
    expect(seed.house).toBe('Checkout');
    expect(seed.personas.map((p) => p.display_name)).toEqual(['Ben', 'Casey']);
    for (const p of seed.personas) {
      expect(Object.keys(p).sort()).toEqual(['display_name', 'grant', 'key']);
    }
    expect(seed.rooms.every((r) => r.judgments_enabled)).toBe(true);
  });

  it('the seed gives the caller ask-only access to private Backend, so the journey ask works (10 section 8 step 4)', () => {
    const backend = loadDemoSeed().rooms.find((r) => r.key === 'backend')!;
    expect(backend.members.find((m) => m.who === 'asha')).toMatchObject({ access: 'ask_only' });
    expect(backend.members.find((m) => m.who === 'ben')).toMatchObject({ access: 'direct' });
    // The ask needs room.ask for the Frontend master as well (INV-04).
    expect(backend.ask_from).toEqual(['frontend']);
  });

  it('the seeded rows: agent membership across rooms, agent House grants, decision scopes (journey steps 4, 5, 7)', async () => {
    const { workspaceId, actor } = await emptyWorkspace();
    await setupDemo(t.db, actor, input());
    const rooms = await roomsOf(workspaceId);
    const fe = rooms.Frontend?.id as string;
    const be = rooms.Backend?.id as string;
    const qaRoom = rooms.QA?.id as string;

    const rows = await t.db
      .selectFrom('room_member as m')
      .innerJoin('principal as p', 'p.id', 'm.principal_id')
      .select(['p.display_name', 'm.room_id', 'm.access', 'm.roles'])
      .where('m.workspace_id', '=', workspaceId)
      .where('p.kind', '=', 'agent')
      .execute();
    const agentsIn = (roomId: string) =>
      rows
        .filter((r) => r.room_id === roomId)
        .map((r) => `${r.display_name}:${r.access}:${r.roles.join(',')}`)
        .sort();
    // The Frontend master may ask Backend (room.ask), never read it (INV-04); no other agent row there.
    expect(agentsIn(be)).toEqual([
      'Backend master:direct:',
      'Backend specialist:direct:',
      'Frontend master:ask_only:',
    ]);
    // The QA agent works in Frontend (a verify task is delegated to a reader of the room); no other visitor.
    expect(agentsIn(fe)).toEqual([
      'Frontend master:direct:',
      'Frontend specialist:direct:',
      'QA agent:direct:',
    ]);
    expect(agentsIn(qaRoom)).toEqual(['QA agent:direct:', 'QA master:direct:']);

    // Every room agent holds the narrowest House grant (04: members hold a grant), so it reads house-scope heads.
    const grants = await t.db
      .selectFrom('house_grant as g')
      .innerJoin('principal as p', 'p.id', 'g.principal_id')
      .select(['p.display_name', 'g.level', 'g.is_admin'])
      .where('g.workspace_id', '=', workspaceId)
      .where('p.kind', '=', 'agent')
      .execute();
    expect(grants).toHaveLength(6);
    for (const g of grants) expect(g).toMatchObject({ level: 'explicit', is_admin: false });

    const decisions = await t.db
      .selectFrom('decision')
      .select(['key', 'release_scope'])
      .where('workspace_id', '=', workspaceId)
      .execute();
    expect(decisions.length).toBeGreaterThan(0);
    for (const d of decisions) {
      expect(d.release_scope).toBe(d.key === 'retry-rule' ? 'house' : 'room');
    }
    expect(decisions.some((d) => d.key === 'retry-rule')).toBe(true);
  });
});
