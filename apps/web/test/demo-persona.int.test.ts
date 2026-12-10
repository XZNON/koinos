import * as tk from '@koinos/testkit';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { demoRoom, startDemoKit, fitFor, type DemoKit, type DemoRoom } from './demo-helpers.js';
import { api, commandKey, errorCode, sessionFor, sessionOf } from './helpers.js';
import { memberWithHome } from '@koinos/testkit';

let kit: DemoKit;
let off: DemoKit;
let d: DemoRoom;

beforeAll(async () => {
  kit = await startDemoKit(tk);
  off = await startDemoKit(tk, { demoModeAllowed: false }, kit.s.t);
  d = await demoRoom(kit.tk, kit.s.t.db);
});
afterAll(async () => {
  await off.s.close();
  await kit.s.close();
});

const ACT = '/api/v1/demo/personas';
const asHeader = (id: string) => ({ 'x-koinos-act-as': id });

describe('INV-29 flags', () => {
  it('INV-29 env flag off: personas, act-as, faults are 404 for cookie and FIT', async () => {
    const cookie = await sessionFor(kit.s.t, d.r.lead);
    const fit = { fit: fitFor(d.r) };
    expect((await api(off.s.app, 'GET', '/demo/personas', { session: cookie })).status).toBe(404);
    expect(
      (
        await api(off.s.app, 'POST', '/demo/act-as', {
          session: cookie,
          body: { principalId: d.ben.principalId },
        })
      ).status,
    ).toBe(404);
    const fault = { commandKey: commandKey(), kind: 'drop_next_jira_reply' };
    expect(
      (await api(off.s.app, 'POST', '/demo/faults', { session: cookie, body: fault })).status,
    ).toBe(404);
    expect((await off.s.fit('GET', ACT, fit)).status).toBe(404);
    expect((await off.s.fit('POST', '/api/v1/demo/faults', { ...fit, body: fault })).status).toBe(
      404,
    );
    expect(
      (
        await off.s.fit('GET', '/api/v1/auth/session', {
          ...fit,
          headers: asHeader(d.ben.principalId),
        })
      ).status,
    ).toBe(404);
  });

  it('INV-29 workspace.demo_mode false (env on): personas, act-as, faults are 404', async () => {
    const plain = await demoRoom(kit.tk, kit.s.t.db, { demoMode: false });
    const cookie = await sessionFor(kit.s.t, plain.r.lead);
    expect((await api(kit.s.app, 'GET', '/demo/personas', { session: cookie })).status).toBe(404);
    expect(
      (
        await api(kit.s.app, 'POST', '/demo/act-as', {
          session: cookie,
          body: { principalId: null },
        })
      ).status,
    ).toBe(404);
    const fault = { commandKey: commandKey(), kind: 'drop_next_jira_reply' };
    expect(
      (await api(kit.s.app, 'POST', '/demo/faults', { session: cookie, body: fault })).status,
    ).toBe(404);
    const session = await api(kit.s.app, 'GET', '/auth/session', { session: cookie });
    expect(sessionOf(session)).toMatchObject({
      personaSwitchAvailable: false,
      demoSetupAvailable: false,
    });
  });

  it('INV-29 DN-14 the database refuses personas outside a demo workspace and un-setting demo_mode', async () => {
    const plain = await demoRoom(kit.tk, kit.s.t.db, { demoMode: false });
    await expect(
      kit.s.t.db
        .insertInto('principal')
        .values({
          workspace_id: plain.r.workspaceId,
          kind: 'user',
          display_name: 'X',
          simulated: true,
        })
        .execute(),
    ).rejects.toThrow();
    await expect(
      kit.s.t.db
        .updateTable('workspace')
        .set({ demo_mode: false })
        .where('id', '=', d.r.workspaceId)
        .execute(),
    ).rejects.toThrow();
  });

  it('INV-29 demoSetupAvailable: env on, real admin, no demo, no Houses', async () => {
    const m = await memberWithHome(kit.s.t.db, { isAdmin: true });
    const cookie = await sessionFor(kit.s.t, m);
    const res = await api(kit.s.app, 'GET', '/auth/session', { session: cookie });
    expect(sessionOf(res)).toMatchObject({
      demoSetupAvailable: true,
      personaSwitchAvailable: false,
    });
    const viaOff = await sessionFor(off.s.t, m);
    expect(
      sessionOf(await api(off.s.app, 'GET', '/auth/session', { session: viaOff })),
    ).toMatchObject({ demoSetupAvailable: false });
  });
});

describe('INV-29 FIT header', () => {
  it('INV-29 X-Koinos-Act-As with a non-admin real person, a real target, another workspace or an unknown id -> 404; no header is unaffected', async () => {
    const other = await demoRoom(kit.tk, kit.s.t.db);
    const get = (id: string, accountId = d.r.publisherAccountId) =>
      kit.s.fit('GET', '/api/v1/auth/session', {
        fit: { installationId: d.r.installationId!, accountId },
        headers: asHeader(id),
      });
    expect((await get(d.casey.principalId)).status).toBe(200);
    expect((await get(d.r.member.principalId)).status).toBe(404);
    expect((await get(other.ben.principalId)).status).toBe(404);
    expect((await get(crypto.randomUUID())).status).toBe(404);
    expect((await get('not-a-uuid')).status).toBe(404);
    await kit.s.t.db
      .updateTable('principal')
      .set({ is_admin: false })
      .where('id', '=', d.r.publisher.principalId)
      .execute();
    expect((await get(d.ben.principalId)).status).toBe(404);
    const plain = await kit.s.fit('GET', '/api/v1/auth/session', { fit: fitFor(d.r) });
    expect(plain.status).toBe(200);
    await kit.s.t.db
      .updateTable('principal')
      .set({ is_admin: true })
      .where('id', '=', d.r.publisher.principalId)
      .execute();
  });

  it('INV-29 SessionDto as a persona over FIT: actor Ben, real principal the person, not admin', async () => {
    const res = await kit.s.fit('GET', '/api/v1/auth/session', {
      fit: fitFor(d.r),
      headers: asHeader(d.ben.principalId),
    });
    expect(sessionOf(res)).toMatchObject({
      actor: { id: d.ben.principalId, simulated: true },
      realPrincipal: { id: d.r.publisher.principalId },
      homeRoomId: d.ben.homeRoomId,
      isAdmin: false,
      personaSwitchAvailable: true,
      workspace: { demoMode: true },
    });
  });
});

describe('INV-29 cookie persona', () => {
  it('INV-29 act-as sets the session persona; null returns to the real person', async () => {
    const cookie = await sessionFor(kit.s.t, d.r.lead);
    const list = await api(kit.s.app, 'GET', '/demo/personas', { session: cookie });
    expect(list.body).toHaveLength(2);
    const as = await api(kit.s.app, 'POST', '/demo/act-as', {
      session: cookie,
      body: { principalId: d.ben.principalId },
    });
    expect(sessionOf(as)).toMatchObject({
      actor: { id: d.ben.principalId, simulated: true },
      realPrincipal: { id: d.r.lead.principalId },
      isAdmin: false,
      personaSwitchAvailable: true,
    });
    const back = await api(kit.s.app, 'POST', '/demo/act-as', {
      session: cookie,
      body: { principalId: null },
    });
    expect(sessionOf(back).actor.id).toBe(d.r.lead.principalId);
    const target = await api(kit.s.app, 'POST', '/demo/act-as', {
      session: cookie,
      body: { principalId: d.r.member.principalId },
    });
    expect(target.status).toBe(404);
  });

  it('INV-29 a real non-admin member sees demoMode true and no switcher', async () => {
    const cookie = await sessionFor(kit.s.t, d.r.member);
    const res = sessionOf(await api(kit.s.app, 'GET', '/auth/session', { session: cookie }));
    expect(res.workspace.demoMode).toBe(true);
    expect(res.personaSwitchAvailable).toBe(false);
    expect((await api(kit.s.app, 'GET', '/demo/personas', { session: cookie })).status).toBe(404);
  });

  it('INV-29 X-Koinos-Act-As on a cookie request is ignored', async () => {
    const cookie = await sessionFor(kit.s.t, d.r.lead);
    const res = await api(kit.s.app, 'GET', '/auth/session', {
      session: cookie,
      headers: asHeader(d.ben.principalId),
    });
    expect(sessionOf(res).actor.id).toBe(d.r.lead.principalId);
  });

  it('INV-29 INV-01 persona writes record the real person, and every simulated actor has one', async () => {
    const cookie = await sessionFor(kit.s.t, d.r.lead);
    await api(kit.s.app, 'POST', '/demo/act-as', {
      session: cookie,
      body: { principalId: d.ben.principalId },
    });
    const msg = await api(kit.s.app, 'POST', `/rooms/${d.r.roomId}/messages`, {
      session: cookie,
      body: { commandKey: commandKey(), body: 'hello from Ben', addressedIds: [] },
    });
    expect(msg.status).toBe(201);
    const row = await kit.s.t.db
      .selectFrom('message')
      .select(['author_principal_id', 'real_principal_id'])
      .where('room_id', '=', d.r.roomId)
      .where('body', '=', 'hello from Ben')
      .executeTakeFirstOrThrow();
    expect(row).toEqual({
      author_principal_id: d.ben.principalId,
      real_principal_id: d.r.lead.principalId,
    });
    const events = await api(kit.s.app, 'GET', `/rooms/${d.r.roomId}/events`, { session: cookie });
    expect(JSON.stringify(events.body)).toContain('"simulated":true');
    const bad = await kit.s.t.db
      .selectFrom('event as e')
      .innerJoin('principal as a', 'a.id', 'e.actor_principal_id')
      .innerJoin('principal as r', 'r.id', 'e.real_principal_id')
      .select('e.id')
      .where('a.simulated', '=', true)
      .where((eb) => eb.or([eb('r.simulated', '=', true), eb('r.is_admin', '=', false)]))
      .execute();
    expect(bad).toHaveLength(0);
  });

  it('INV-29 persona re-checked every request: failure -> 404, session reset, event names the real person', async () => {
    const m = await demoRoom(kit.tk, kit.s.t.db);
    const cookie = await sessionFor(kit.s.t, m.r.lead);
    await api(kit.s.app, 'POST', '/demo/act-as', {
      session: cookie,
      body: { principalId: m.ben.principalId },
    });
    // The same session reaches the app with the env flag off.
    const first = await api(off.s.app, 'GET', '/auth/session', { session: cookie });
    expect(first.status).toBe(404);
    expect(errorCode(first)).toBe('not_found');
    const session = await kit.s.t.db
      .selectFrom('auth_session')
      .select(['principal_id', 'acting_principal_id'])
      .where('principal_id', '=', m.r.lead.principalId)
      .executeTakeFirstOrThrow();
    expect(session.acting_principal_id).toBe(session.principal_id);
    const ev = await kit.s.t.db
      .selectFrom('event')
      .select(['room_id', 'actor_principal_id', 'real_principal_id', 'subject_id'])
      .where('kind', '=', 'demo.persona_reset')
      .where('workspace_id', '=', m.r.workspaceId)
      .execute();
    expect(ev).toEqual([
      {
        room_id: m.r.lead.homeRoomId,
        actor_principal_id: m.r.lead.principalId,
        real_principal_id: m.r.lead.principalId,
        subject_id: m.ben.principalId,
      },
    ]);
    const second = await api(off.s.app, 'GET', '/auth/session', { session: cookie });
    expect(second.status).toBe(200);
    expect(sessionOf(second).actor.id).toBe(m.r.lead.principalId);
  });

  it('INV-29 a deactivated persona in a cookie session is 404 + reset + event, not 401; the next request is the real person', async () => {
    const m = await demoRoom(kit.tk, kit.s.t.db);
    const cookie = await sessionFor(kit.s.t, m.r.lead);
    await api(kit.s.app, 'POST', '/demo/act-as', {
      session: cookie,
      body: { principalId: m.ben.principalId },
    });
    await kit.s.t.db
      .updateTable('principal')
      .set({ status: 'suspended' })
      .where('id', '=', m.ben.principalId)
      .execute();
    const first = await api(kit.s.app, 'GET', '/auth/session', { session: cookie });
    expect(first.status).toBe(404);
    expect(errorCode(first)).toBe('not_found');
    const row = await kit.s.t.db
      .selectFrom('auth_session')
      .select(['principal_id', 'acting_principal_id'])
      .where('principal_id', '=', m.r.lead.principalId)
      .executeTakeFirstOrThrow();
    expect(row.acting_principal_id).toBe(row.principal_id);
    const ev = await kit.s.t.db
      .selectFrom('event')
      .select(['subject_id', 'real_principal_id'])
      .where('kind', '=', 'demo.persona_reset')
      .where('workspace_id', '=', m.r.workspaceId)
      .execute();
    expect(ev).toEqual([
      { subject_id: m.ben.principalId, real_principal_id: m.r.lead.principalId },
    ]);
    const second = await api(kit.s.app, 'GET', '/auth/session', { session: cookie });
    expect(second.status).toBe(200);
    expect(sessionOf(second).actor.id).toBe(m.r.lead.principalId);
  });

  it('INV-29 a deactivated real person is still 401', async () => {
    const m = await demoRoom(kit.tk, kit.s.t.db);
    const cookie = await sessionFor(kit.s.t, m.r.lead);
    await kit.s.t.db
      .updateTable('principal')
      .set({ status: 'suspended' })
      .where('id', '=', m.r.lead.principalId)
      .execute();
    expect((await api(kit.s.app, 'GET', '/auth/session', { session: cookie })).status).toBe(401);
  });

  it('INV-29 POST /auth/workspace re-points the actor to the new principal', async () => {
    const m = await demoRoom(kit.tk, kit.s.t.db);
    const cookie = await sessionFor(kit.s.t, m.r.lead);
    await api(kit.s.app, 'POST', '/demo/act-as', {
      session: cookie,
      body: { principalId: m.ben.principalId },
    });
    const res = await api(kit.s.app, 'POST', '/auth/workspace', {
      session: cookie,
      body: { workspaceId: m.r.workspaceId },
    });
    expect(res.status).toBe(200);
    expect(sessionOf(res).actor.id).toBe(m.r.lead.principalId);
  });
});
