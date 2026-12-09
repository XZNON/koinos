import { memberWithHome } from '@koinos/testkit';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { api, commandKey, sessionFor, startApp, type TestApp, errorCode } from './helpers.js';

let s: TestApp;

beforeAll(async () => {
  s = await startApp();
});
afterAll(async () => {
  await s.close();
});

const RANDOM = '0190aaaa-0000-7000-8000-000000000001';

describe('INV-02 rooms are invisible outside their members', () => {
  it("INV-02 with two workspaces of identical fixtures, A's session on B's room IDs gets 404 identical to a random UUID", async () => {
    const a = await memberWithHome(s.t.db, { displayName: 'Same' });
    const b = await memberWithHome(s.t.db, { displayName: 'Same' });
    const sessionA = await sessionFor(s.t, a);
    const sessionB = await sessionFor(s.t, b);
    const seeded = await api(s.app, 'POST', `/rooms/${b.homeRoomId}/messages`, {
      session: sessionB,
      body: { commandKey: commandKey(), body: 'private to B' },
    });
    expect(seeded.status).toBe(201);

    for (const [method, suffix, body] of [
      ['GET', '', undefined],
      ['GET', '/messages', undefined],
      ['GET', '/events', undefined],
      ['POST', '/messages', { body: 'x' }],
    ] as const) {
      const withBody = body ? { body: { commandKey: commandKey(), ...body } } : {};
      const foreign = await api(s.app, method, `/rooms/${b.homeRoomId}${suffix}`, {
        session: sessionA,
        ...withBody,
      });
      const missing = await api(s.app, method, `/rooms/${RANDOM}${suffix}`, {
        session: sessionA,
        ...withBody,
      });
      expect(foreign.status, `${method} ${suffix}`).toBe(404);
      expect(foreign.raw).toBe(missing.raw);
    }
    const count = await s.t.db
      .selectFrom('message')
      .select((eb) => eb.fn.countAll().as('n'))
      .where('room_id', '=', b.homeRoomId)
      .executeTakeFirstOrThrow();
    expect(Number(count.n)).toBe(1);
  });

  it('a non-member of the same workspace also gets 404', async () => {
    const a = await memberWithHome(s.t.db);
    const colleague = await memberWithHome(s.t.db, { workspaceId: a.workspaceId });
    const session = await sessionFor(s.t, colleague);
    for (const suffix of ['', '/messages', '/events']) {
      const res = await api(s.app, 'GET', `/rooms/${a.homeRoomId}${suffix}`, { session });
      expect(res.status).toBe(404);
      expect(errorCode(res)).toBe('not_found');
    }
  });

  it('GET /rooms/:id returns the Home room to its owner', async () => {
    const me = await memberWithHome(s.t.db);
    const res = await api(s.app, 'GET', `/rooms/${me.homeRoomId}`, {
      session: await sessionFor(s.t, me),
    });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ id: me.homeRoomId, kind: 'home', lastSeq: 0 });
  });
});
