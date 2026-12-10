import { HandoffDto } from '@koinos/contracts';
import { memberWithHome, sendRoom, type SendRoom } from '@koinos/testkit';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { api, commandKey, sessionFor, startApp, type TestApp } from './helpers.js';

let s: TestApp;
let r: SendRoom;
let admin: string;
let lead: string;

beforeAll(async () => {
  s = await startApp();
  r = await sendRoom(s.t.db);
  // The lead administers the House so the tests can revoke and downgrade grants over HTTP.
  await s.t.db
    .insertInto('house_grant')
    .values({
      workspace_id: r.workspaceId,
      house_id: r.houseId,
      principal_id: r.lead.principalId,
      level: 'full',
      is_admin: true,
    })
    .onConflict((oc) => oc.columns(['house_id', 'principal_id']).doUpdateSet({ is_admin: true }))
    .execute();
  admin = await sessionFor(s.t, r.lead);
  lead = admin;
});
afterAll(async () => {
  await s.close();
});

/** A person who reaches the room only through a full House grant: no room row. */
async function grantHolder() {
  const m = await memberWithHome(s.t.db, { workspaceId: r.workspaceId });
  await s.t.db
    .insertInto('house_grant')
    .values({
      workspace_id: r.workspaceId,
      house_id: r.houseId,
      principal_id: m.principalId,
      level: 'full',
      is_admin: false,
    })
    .execute();
  return m;
}

const roomGen = async (): Promise<number> =>
  (
    await s.t.db
      .selectFrom('room')
      .select('control_generation')
      .where('id', '=', r.roomId)
      .executeTakeFirstOrThrow()
  ).control_generation;

async function offerTo(principalId: string, accept?: string): Promise<HandoffDto> {
  const g = await roomGen();
  const o = await api(s.app, 'POST', '/handoffs', {
    session: lead,
    body: {
      commandKey: commandKey(),
      kind: 'lease',
      roomId: r.roomId,
      toPrincipalId: principalId,
      expectedGeneration: g,
    },
  });
  expect(o.status).toBe(201);
  const h = HandoffDto.parse(o.body);
  if (accept) {
    const a = await api(s.app, 'POST', `/handoffs/${h.id}/accept`, {
      session: accept,
      body: { commandKey: commandKey(), expectedGeneration: g },
    });
    expect(a.status).toBe(200);
  }
  return h;
}

const stateOf = async (id: string): Promise<string> =>
  (
    await s.t.db
      .selectFrom('handoff')
      .select('state')
      .where('id', '=', id)
      .executeTakeFirstOrThrow()
  ).state;

describe('access loss without a room row ends the handoff (Q10)', () => {
  it('a recipient whose full House grant is revoked: the offer is cancelled', async () => {
    const m = await grantHolder();
    const h = await offerTo(m.principalId);
    const res = await api(s.app, 'DELETE', `/houses/${r.houseId}/grants/${m.principalId}`, {
      session: admin,
      body: { commandKey: commandKey() },
    });
    expect(res.status).toBeLessThan(300);
    expect(await stateOf(h.id)).toBe('cancelled');
  });

  it('a holder whose full grant is revoked: the lease is revoked, generation + 1', async () => {
    const m = await grantHolder();
    const g0 = await roomGen();
    const h = await offerTo(m.principalId, await sessionFor(s.t, m));
    await api(s.app, 'DELETE', `/houses/${r.houseId}/grants/${m.principalId}`, {
      session: admin,
      body: { commandKey: commandKey() },
    });
    expect(await stateOf(h.id)).toBe('revoked');
    expect(await roomGen()).toBeGreaterThanOrEqual(g0 + 2);
  });

  it('a full grant downgraded to explicit (no row): the offer is cancelled', async () => {
    const m = await grantHolder();
    const h = await offerTo(m.principalId);
    const res = await api(s.app, 'PUT', `/houses/${r.houseId}/grants/${m.principalId}`, {
      session: admin,
      body: { commandKey: commandKey(), level: 'explicit', isAdmin: false },
    });
    expect(res.status).toBe(200);
    expect(await stateOf(h.id)).toBe('cancelled');
  });

  it('a direct member limited to ask_only: the offer is cancelled', async () => {
    const m = await memberWithHome(s.t.db, { workspaceId: r.workspaceId });
    await s.t.db
      .insertInto('house_grant')
      .values({
        workspace_id: r.workspaceId,
        house_id: r.houseId,
        principal_id: m.principalId,
        level: 'explicit',
        is_admin: false,
      })
      .execute();
    await s.t.db
      .insertInto('room_member')
      .values({
        workspace_id: r.workspaceId,
        room_id: r.roomId,
        principal_id: m.principalId,
        access: 'direct',
        added_by: r.lead.principalId,
      })
      .execute();
    const h = await offerTo(m.principalId);
    const res = await api(s.app, 'PUT', `/rooms/${r.roomId}/members/${m.principalId}`, {
      session: lead,
      body: { commandKey: commandKey(), access: 'ask_only', roles: [] },
    });
    expect(res.status).toBe(200);
    expect(await stateOf(h.id)).toBe('cancelled');
  });
});
