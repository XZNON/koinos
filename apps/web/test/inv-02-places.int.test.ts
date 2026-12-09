import { twoWorkspaces, type TwoWorkspaces } from '@koinos/testkit';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { api, commandKey, sessionFor, startApp, type TestApp } from './helpers.js';

let s: TestApp;
let w: TwoWorkspaces;
let session: string;

beforeAll(async () => {
  s = await startApp();
  w = await twoWorkspaces(s.t.db);
  // A's most powerful person: lead of A's room, House admin.
  session = await sessionFor(s.t, w.a.houseAdmin);
});
afterAll(async () => {
  await s.close();
});

const RANDOM = '0190aaaa-0000-7000-8000-000000000001';
const RANDOM_2 = '0190aaaa-0000-7000-8000-000000000002';

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
interface Probe {
  name: string;
  method: Method;
  /** The path with B's ID, and the same path with a random UUID. */
  paths: (foreign: boolean) => string;
  body?: (foreign: boolean) => Record<string, unknown>;
}

const probes = (): Probe[] => [
  { name: 'GET /houses/:id', method: 'GET', paths: (x) => `/houses/${x ? w.b.houseId : RANDOM}` },
  {
    name: 'PUT grant on a House of B',
    method: 'PUT',
    paths: (x) => `/houses/${x ? w.b.houseId : RANDOM}/grants/${w.a.full.principalId}`,
    body: () => ({ level: 'full', isAdmin: false }),
  },
  {
    name: 'PUT grant for a principal of B',
    method: 'PUT',
    paths: (x) => `/houses/${w.a.houseId}/grants/${x ? w.b.full.principalId : RANDOM}`,
    body: () => ({ level: 'full', isAdmin: false }),
  },
  {
    name: 'DELETE grant on a House of B',
    method: 'DELETE',
    paths: (x) => `/houses/${x ? w.b.houseId : RANDOM}/grants/${w.a.full.principalId}`,
  },
  {
    name: 'DELETE grant of a principal of B',
    method: 'DELETE',
    paths: (x) => `/houses/${w.a.houseId}/grants/${x ? w.b.full.principalId : RANDOM}`,
  },
  {
    name: 'POST /rooms into a House of B',
    method: 'POST',
    paths: () => '/rooms',
    body: (x) => ({ houseId: x ? w.b.houseId : RANDOM, kind: 'room', name: 'x' }),
  },
  {
    name: 'POST /rooms with memberIds of B',
    method: 'POST',
    paths: () => '/rooms',
    body: (x) => ({
      houseId: w.a.houseId,
      kind: 'room',
      name: 'x',
      memberIds: [x ? w.b.full.principalId : RANDOM],
    }),
  },
  {
    name: 'POST /rooms with agentIds of B',
    method: 'POST',
    paths: () => '/rooms',
    body: (x) => ({
      houseId: w.a.houseId,
      kind: 'room',
      name: 'x',
      agentIds: [x ? w.b.agentId : RANDOM],
    }),
  },
  {
    name: 'POST /rooms workroom with a task of B',
    method: 'POST',
    paths: () => '/rooms',
    body: (x) => ({
      houseId: w.a.houseId,
      kind: 'workroom',
      name: 'x',
      originTaskId: x ? w.b.workroom.originTaskId : RANDOM,
    }),
  },
  {
    name: 'GET /rooms?houseId',
    method: 'GET',
    paths: (x) => `/rooms?houseId=${x ? w.b.houseId : RANDOM}`,
  },
  { name: 'GET /rooms/:id', method: 'GET', paths: (x) => `/rooms/${x ? w.b.room.id : RANDOM}` },
  {
    name: 'PATCH /rooms/:id',
    method: 'PATCH',
    paths: (x) => `/rooms/${x ? w.b.room.id : RANDOM}`,
    body: () => ({ name: 'renamed' }),
  },
  {
    name: 'PUT member of a room of B',
    method: 'PUT',
    paths: (x) => `/rooms/${x ? w.b.room.id : RANDOM}/members/${w.a.full.principalId}`,
    body: () => ({ access: 'direct', roles: [] }),
  },
  {
    name: 'PUT member that is a principal of B',
    method: 'PUT',
    paths: (x) => `/rooms/${w.a.room.id}/members/${x ? w.b.full.principalId : RANDOM}`,
    body: () => ({ access: 'direct', roles: [] }),
  },
  {
    name: 'DELETE member of a room of B',
    method: 'DELETE',
    paths: (x) => `/rooms/${x ? w.b.room.id : RANDOM}/members/${w.a.explicit.principalId}`,
  },
  {
    name: 'DELETE member that is a principal of B',
    method: 'DELETE',
    paths: (x) => `/rooms/${w.a.room.id}/members/${x ? w.b.explicit.principalId : RANDOM}`,
  },
  {
    name: 'GET /principals?roomId',
    method: 'GET',
    paths: (x) => `/principals?roomId=${x ? w.b.room.id : RANDOM}`,
  },
  {
    name: 'GET presence',
    method: 'GET',
    paths: (x) => `/rooms/${x ? w.b.room.id : RANDOM}/presence`,
  },
  {
    name: 'POST presence',
    method: 'POST',
    paths: (x) => `/rooms/${x ? w.b.room.id : RANDOM}/presence`,
  },
];

describe('INV-02 every S2a place route hides workspace B from A', () => {
  it("INV-02 with two workspaces of identical fixtures, every S2a place route from A with B's IDs is a 404 identical to a random UUID", async () => {
    for (const p of probes()) {
      const call = (foreign: boolean) =>
        api(s.app, p.method, p.paths(foreign), {
          session,
          ...(p.method === 'GET' || (p.method === 'POST' && !p.body)
            ? {}
            : { body: { commandKey: commandKey(), ...p.body?.(foreign) } }),
        });
      const foreign = await call(true);
      const missing = await call(false);
      expect(foreign.status, p.name).toBe(404);
      expect(foreign.raw, p.name).toBe(missing.raw);
    }
  });

  it("B's data is untouched by those attempts", async () => {
    const rooms = await s.t.db
      .selectFrom('room')
      .select('name')
      .where('workspace_id', '=', w.b.workspaceId)
      .execute();
    expect(rooms.map((r) => r.name).sort()).toEqual(
      ['General', 'Home', 'Home', 'Home', 'Home', 'Home', 'Secret', 'Work'].sort(),
    );
    const grants = await s.t.db
      .selectFrom('house_grant')
      .select((eb) => eb.fn.countAll().as('n'))
      .where('workspace_id', '=', w.b.workspaceId)
      .executeTakeFirstOrThrow();
    expect(Number(grants.n)).toBe(3);
  });

  it('GET /houses and GET /principals from A list nothing of B', async () => {
    const adminSession = await sessionFor(s.t, w.a.admin);
    for (const sess of [session, adminSession]) {
      const houses = await api(s.app, 'GET', '/houses', { session: sess });
      expect(houses.raw).not.toContain(w.b.houseId);
      const principals = await api(s.app, 'GET', '/principals', { session: sess });
      for (const p of [w.b.admin, w.b.full, w.b.explicit, w.b.outsider, w.b.houseAdmin]) {
        expect(principals.raw).not.toContain(p.principalId);
      }
      expect(principals.raw).not.toContain(w.b.agentId);
    }
  });

  it('a random UUID differs from nothing: both IDs are plain 404s', async () => {
    const res = await api(s.app, 'GET', `/rooms/${RANDOM_2}`, { session });
    expect(res.status).toBe(404);
  });
});
