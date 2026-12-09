import { hashLinkToken } from '@koinos/core';
import { CreateInvitationResponse, InvitationListDto } from '@koinos/contracts';
import { twoWorkspaces, type TwoWorkspaces } from '@koinos/testkit';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { api, commandKey, errorCode, sessionFor, startApp, type TestApp } from './helpers.js';

let s: TestApp;
let w: TwoWorkspaces;
let admin: string;
let houseAdmin: string;
let explicit: string;

beforeAll(async () => {
  s = await startApp();
  w = await twoWorkspaces(s.t.db);
  admin = await sessionFor(s.t, w.a.admin);
  houseAdmin = await sessionFor(s.t, w.a.houseAdmin);
  explicit = await sessionFor(s.t, w.a.explicit);
});
afterAll(async () => {
  await s.close();
});

const create = (session: string, body: Record<string, unknown>) =>
  api(s.app, 'POST', '/invitations', {
    session,
    body: { commandKey: commandKey(), kind: 'member', roomIds: [], ...body },
  });
const tokenOf = (link: string): string => link.slice(link.indexOf('#') + 1);

describe('POST /invitations (member)', () => {
  it('a workspace admin gets 201 with the link once; GET and replay never carry it; the database holds the hash', async () => {
    const key = commandKey();
    const body = { commandKey: key, kind: 'member', email: 'new1@example.test', roomIds: [] };
    const res = await api(s.app, 'POST', '/invitations', { session: admin, body });
    expect(res.status).toBe(201);
    const made = CreateInvitationResponse.parse(res.body);
    expect(made.link).toMatch(/^http:\/\/localhost:5173\/invite#.+/);
    const token = tokenOf(made.link ?? '');

    const row = await s.t.db
      .selectFrom('invitation')
      .selectAll()
      .where('id', '=', made.invitation.id)
      .executeTakeFirstOrThrow();
    expect(Buffer.from(row.token_hash).equals(hashLinkToken(token))).toBe(true);
    expect(JSON.stringify(row)).not.toContain(token);
    const days = (row.expires_at.getTime() - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(6.9);
    expect(days).toBeLessThanOrEqual(7);

    const list = await api(s.app, 'GET', '/invitations', { session: admin });
    expect(list.raw).not.toContain(token);
    expect(InvitationListDto.parse(list.body).items.map((i) => i.id)).toContain(made.invitation.id);

    const replay = await api(s.app, 'POST', '/invitations', { session: admin, body });
    expect(replay.status).toBe(201);
    expect(replay.raw).not.toContain(token);
    expect(CreateInvitationResponse.parse(replay.body)).toEqual({ invitation: made.invitation });
    const receipts = await s.t.db.selectFrom('command_receipt').select('result').execute();
    expect(JSON.stringify(receipts)).not.toContain(token);
    const count = await s.t.db
      .selectFrom('invitation')
      .select('id')
      .where('email', '=', 'new1@example.test')
      .execute();
    expect(count).toHaveLength(1);
  });

  it('a House admin may invite into their House; a plain member is 403; a stranger to the House is 404', async () => {
    const ok = await create(houseAdmin, { houseId: w.a.houseId, houseLevel: 'full' });
    expect(ok.status).toBe(201);
    const noHouse = await create(houseAdmin, {});
    expect(noHouse.status).toBe(403);
    const plain = await create(explicit, {});
    expect(plain.status).toBe(403);
    const asExplicitInHouse = await create(explicit, { houseId: w.a.houseId, houseLevel: 'full' });
    expect(asExplicitInHouse.status).toBe(403);
    const outsider = await create(await sessionFor(s.t, w.a.outsider), {
      houseId: w.a.houseId,
      houseLevel: 'full',
    });
    expect(outsider.status).toBe(404);
  });

  it('INV-02 houseId, roomIds or targetPrincipalId of workspace B give the same 404 as a random UUID', async () => {
    const RANDOM = '0190aaaa-0000-7000-8000-000000000001';
    const probe = async (body: Record<string, unknown>) => {
      const r = await create(admin, body);
      return { status: r.status, code: errorCode(r) };
    };
    const foreign = await probe({ houseId: w.b.houseId, houseLevel: 'full' });
    const random = await probe({ houseId: RANDOM, houseLevel: 'full' });
    expect(foreign).toEqual({ status: 404, code: 'not_found' });
    expect(foreign).toEqual(random);
    const rooms = await probe({
      houseId: w.a.houseId,
      houseLevel: 'explicit',
      roomIds: [w.b.room.id],
    });
    expect(rooms).toEqual({ status: 404, code: 'not_found' });
    const reset = await api(s.app, 'POST', '/invitations', {
      session: admin,
      body: {
        commandKey: commandKey(),
        kind: 'password_reset',
        roomIds: [],
        targetPrincipalId: w.b.full.principalId,
      },
    });
    expect(reset.status).toBe(404);
  });

  it('accept with houseLevel full: the person sees a room created afterwards', async () => {
    const made = CreateInvitationResponse.parse(
      (await create(houseAdmin, { houseId: w.a.houseId, houseLevel: 'full' })).body,
    );
    const token = tokenOf(made.link ?? '');
    const acc = await api(s.app, 'POST', '/invitations/accept', {
      body: { token, email: 'full-new@example.test', password: 'a-long-password' },
    });
    expect(acc.status).toBe(200);
    const session = acc.cookies.find((c) => c.name === 'koinos_session')?.value;
    const newRoom = await api(s.app, 'POST', '/rooms', {
      session: houseAdmin,
      body: { commandKey: commandKey(), houseId: w.a.houseId, kind: 'room', name: 'Later' },
    });
    expect(newRoom.status).toBe(201);
    const list = await api(s.app, 'GET', `/rooms?houseId=${w.a.houseId}`, { session });
    expect(JSON.stringify(list.body)).toContain('Later');
  });

  it('accept with explicit and roomIds: exactly those rooms, and a room_member.set event in each', async () => {
    const made = CreateInvitationResponse.parse(
      (
        await create(houseAdmin, {
          houseId: w.a.houseId,
          houseLevel: 'explicit',
          roomIds: [w.a.room.id],
        })
      ).body,
    );
    const acc = await api(s.app, 'POST', '/invitations/accept', {
      body: {
        token: tokenOf(made.link ?? ''),
        email: 'explicit-new@example.test',
        password: 'a-long-password',
      },
    });
    expect(acc.status).toBe(200);
    const session = acc.cookies.find((c) => c.name === 'koinos_session')?.value;
    const list = await api(s.app, 'GET', `/rooms?houseId=${w.a.houseId}`, { session });
    const names = (list.body as { items: { id: string }[] }).items.map((r) => r.id);
    expect(names).toEqual([w.a.room.id]);
    const ev = await s.t.db
      .selectFrom('event')
      .select(['kind', 'actor_principal_id'])
      .where('room_id', '=', w.a.room.id)
      .where('kind', '=', 'room_member.set')
      .execute();
    expect(ev.length).toBeGreaterThan(0);
    expect(ev.some((e) => e.actor_principal_id === w.a.houseAdmin.principalId)).toBe(true);
  });

  it('DN-7 an invitation past 7 days is not_found on preview and accept, and flips to expired', async () => {
    const made = CreateInvitationResponse.parse((await create(admin, {})).body);
    const token = tokenOf(made.link ?? '');
    await s.t.db
      .updateTable('invitation')
      .set({ expires_at: new Date(Date.now() - 1000) })
      .where('id', '=', made.invitation.id)
      .execute();
    const preview = await api(s.app, 'POST', '/invitations/preview', { body: { token } });
    expect(preview.status).toBe(404);
    const state = await s.t.db
      .selectFrom('invitation')
      .select('state')
      .where('id', '=', made.invitation.id)
      .executeTakeFirstOrThrow();
    expect(state.state).toBe('expired');
    const acc = await api(s.app, 'POST', '/invitations/accept', {
      body: { token, email: 'late@example.test', password: 'a-long-password' },
    });
    expect(acc.status).toBe(404);
  });

  it('revoke: preview is 404, revoking twice is 409, a stranger gets 404', async () => {
    const made = CreateInvitationResponse.parse((await create(admin, {})).body);
    const token = tokenOf(made.link ?? '');
    const stranger = await api(s.app, 'DELETE', `/invitations/${made.invitation.id}`, {
      session: explicit,
      body: { commandKey: commandKey() },
    });
    expect(stranger.status).toBe(404);
    const del = await api(s.app, 'DELETE', `/invitations/${made.invitation.id}`, {
      session: admin,
      body: { commandKey: commandKey() },
    });
    expect(del.status).toBe(204);
    const preview = await api(s.app, 'POST', '/invitations/preview', { body: { token } });
    expect(preview.status).toBe(404);
    const again = await api(s.app, 'DELETE', `/invitations/${made.invitation.id}`, {
      session: admin,
      body: { commandKey: commandKey() },
    });
    expect(again.status).toBe(409);
    expect(errorCode(again)).toBe('conflict');
  });

  it('DN-2 no route creates an account or workspace without a pending invitation', async () => {
    const random = await api(s.app, 'POST', '/invitations/accept', {
      body: { token: 'x'.repeat(43), email: 'nobody@example.test', password: 'a-long-password' },
    });
    expect(random.status).toBe(404);
    for (const path of ['/sign-up', '/auth/sign-up', '/auth/register', '/workspaces']) {
      const res = await api(s.app, 'POST', path, {
        body: { email: 'a@example.test', password: 'a-long-password', name: 'x' },
      });
      expect(res.status).toBe(404);
    }
    const none = await s.t.db
      .selectFrom('user_account')
      .select('id')
      .where('email', '=', 'nobody@example.test')
      .execute();
    expect(none).toHaveLength(0);
  });

  it('INV-02 every new route requires a session', async () => {
    const routes: ['GET' | 'POST' | 'DELETE', string][] = [
      ['POST', '/invitations'],
      ['GET', '/invitations'],
      ['DELETE', '/invitations/0190aaaa-0000-7000-8000-000000000001'],
      ['GET', '/home'],
      ['GET', '/notifications'],
      ['POST', '/notifications/0190aaaa-0000-7000-8000-000000000001/open'],
    ];
    for (const [method, path] of routes) {
      const res = await api(s.app, method, path, { body: { commandKey: commandKey() } });
      expect(res.status, `${method} ${path}`).toBe(401);
    }
  });
});
