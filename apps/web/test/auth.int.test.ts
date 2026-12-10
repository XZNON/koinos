import { memberWithHome } from '@koinos/testkit';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  api,
  passwordHash,
  sessionFor,
  startApp,
  PASSWORD,
  type TestApp,
  errorCode,
  sessionOf,
} from './helpers.js';

let s: TestApp;
let hash: string;

beforeAll(async () => {
  s = await startApp({ rateLimits: { authPerMinute: 10, principalPerMinute: 300 } });
  hash = await passwordHash();
});
afterAll(async () => {
  await s.close();
});

describe('auth routes', () => {
  it('unknown email and bad password give byte-identical 401s', async () => {
    const email = 'known@example.test';
    await memberWithHome(s.t.db, { email, passwordHash: hash });
    const bad = await api(s.app, 'POST', '/auth/sign-in', {
      body: { email, password: 'wrong-password' },
    });
    const unknown = await api(s.app, 'POST', '/auth/sign-in', {
      body: { email: 'nobody@example.test', password: 'wrong-password' },
    });
    expect(bad.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(bad.raw).toBe(unknown.raw);
    expect(errorCode(bad)).toBe('unauthenticated');
  });

  it('sign-in returns SessionDto with homeRoomId, and GET /auth/session returns it again', async () => {
    const email = 'session@example.test';
    const me = await memberWithHome(s.t.db, { email, passwordHash: hash, isAdmin: true });
    const res = await api(s.app, 'POST', '/auth/sign-in', {
      body: { email: email.toUpperCase(), password: PASSWORD },
    });
    expect(res.status).toBe(200);
    const token = res.cookies[0]?.value as string;
    const session = await api(s.app, 'GET', '/auth/session', { session: token });
    expect(session.status).toBe(200);
    expect(session.body).toMatchObject({
      homeRoomId: me.homeRoomId,
      isAdmin: true,
      personaSwitchAvailable: false,
      demoSetupAvailable: false,
      actor: { id: me.principalId, kind: 'user' },
      realPrincipal: { id: me.principalId },
      workspace: { id: me.workspaceId, origin: 'standalone' },
    });
    expect(sessionOf(session).workspaces).toHaveLength(1);
    expect(session.raw).not.toContain('password');
  });

  it('the 11th sign-in in a minute gives 429 with Retry-After', async () => {
    const limited = await startApp(
      { rateLimits: { authPerMinute: 10, principalPerMinute: 300 } },
      s.t,
    );
    let last = await api(limited.app, 'POST', '/auth/sign-in', {
      body: { email: 'rl@example.test', password: 'wrong-password' },
    });
    for (let i = 1; i < 10; i++) {
      last = await api(limited.app, 'POST', '/auth/sign-in', {
        body: { email: `rl${i}@example.test`, password: 'wrong-password' },
      });
      expect(last.status).toBe(401);
    }
    const eleventh = await api(limited.app, 'POST', '/auth/sign-in', {
      body: { email: 'rl11@example.test', password: 'wrong-password' },
    });
    expect(eleventh.status).toBe(429);
    expect(errorCode(eleventh)).toBe('rate_limited');
    expect(Number(eleventh.headers['retry-after'])).toBeGreaterThan(0);
    await limited.close();
  });

  it('requests with invalid bodies are counted: the limiter runs before validation', async () => {
    const limited = await startApp(
      { rateLimits: { authPerMinute: 2, principalPerMinute: 300 } },
      s.t,
    );
    const statuses: number[] = [];
    for (let i = 0; i < 5; i++) {
      statuses.push(
        (await api(limited.app, 'POST', '/auth/sign-in', { body: { nope: 1 } })).status,
      );
    }
    expect(statuses).toEqual([400, 400, 429, 429, 429]);
    await limited.close();
  });

  it('the limit also counts per email across IPs', async () => {
    const limited = await startApp(
      { rateLimits: { authPerMinute: 2, principalPerMinute: 300 } },
      s.t,
    );
    const attempt = (ip: string) =>
      limited.app.inject({
        method: 'POST',
        url: '/api/v1/auth/sign-in',
        remoteAddress: ip,
        headers: { 'x-koinos-csrf': '1', origin: 'http://localhost:5173' },
        payload: { email: 'same@example.test', password: 'wrong-password' },
      });
    expect((await attempt('10.0.0.1')).statusCode).toBe(401);
    expect((await attempt('10.0.0.2')).statusCode).toBe(401);
    expect((await attempt('10.0.0.3')).statusCode).toBe(429);
    await limited.close();
  });

  it('a principal over the per-principal limit gets 429', async () => {
    const limited = await startApp(
      { rateLimits: { authPerMinute: 10, principalPerMinute: 3 } },
      s.t,
    );
    const me = await memberWithHome(s.t.db);
    const session = await sessionFor(s.t, me);
    const statuses: number[] = [];
    for (let i = 0; i < 4; i++) {
      statuses.push((await api(limited.app, 'GET', `/rooms/${me.homeRoomId}`, { session })).status);
    }
    expect(statuses).toEqual([200, 200, 200, 429]);
    await limited.close();
  });

  it('a request that slides expiry re-sends the cookie with a fresh 30-day Max-Age; one that does not sends none', async () => {
    const me = await memberWithHome(s.t.db);
    const session = await sessionFor(s.t, me);
    const fresh = await api(s.app, 'GET', '/auth/session', { session });
    expect(fresh.cookies.find((c) => c.name === 'koinos_session')).toBeUndefined();

    await s.t.db
      .updateTable('auth_session')
      .set({ expires_at: new Date(Date.now() + 24 * 60 * 60 * 1000) })
      .where('user_account_id', '=', me.userAccountId)
      .execute();
    const slid = await api(s.app, 'GET', '/auth/session', { session });
    const cookie = slid.cookies.find((c) => c.name === 'koinos_session');
    expect(cookie).toMatchObject({
      value: session,
      httpOnly: true,
      sameSite: 'Lax',
      path: '/',
      maxAge: 30 * 24 * 60 * 60,
    });
  });

  it('the default per-principal limit is 300 per minute, with Retry-After on the 301st', async () => {
    const dflt = await startApp({}, s.t);
    const me = await memberWithHome(s.t.db);
    const session = await sessionFor(s.t, me);
    let last = await api(dflt.app, 'GET', `/rooms/${me.homeRoomId}`, { session });
    for (let i = 1; i < 300; i++) {
      last = await api(dflt.app, 'GET', `/rooms/${me.homeRoomId}`, { session });
    }
    expect(last.status).toBe(200);
    const over = await api(dflt.app, 'GET', `/rooms/${me.homeRoomId}`, { session });
    expect(over.status).toBe(429);
    expect(errorCode(over)).toBe('rate_limited');
    expect(Number(over.headers['retry-after'])).toBeGreaterThan(0);
    await dflt.close();
  });

  it('sliding expiry moves expires_at forward', async () => {
    const me = await memberWithHome(s.t.db);
    const session = await sessionFor(s.t, me);
    const soon = new Date(Date.now() + 24 * 60 * 60 * 1000);
    await s.t.db
      .updateTable('auth_session')
      .set({ expires_at: soon })
      .where('user_account_id', '=', me.userAccountId)
      .execute();
    const res = await api(s.app, 'GET', '/auth/session', { session });
    expect(res.status).toBe(200);
    const row = await s.t.db
      .selectFrom('auth_session')
      .select('expires_at')
      .where('user_account_id', '=', me.userAccountId)
      .executeTakeFirstOrThrow();
    const days = (row.expires_at.getTime() - Date.now()) / (24 * 60 * 60 * 1000);
    expect(days).toBeGreaterThan(29.9);
  });

  it('sign-out clears the cookie and deletes the session', async () => {
    const me = await memberWithHome(s.t.db);
    const session = await sessionFor(s.t, me);
    const res = await api(s.app, 'POST', '/auth/sign-out', { session });
    expect(res.status).toBe(204);
    expect(res.cookies[0]).toMatchObject({ name: 'koinos_session', value: '' });
    const left = await s.t.db
      .selectFrom('auth_session')
      .select('token_hash')
      .where('user_account_id', '=', me.userAccountId)
      .execute();
    expect(left).toHaveLength(0);
  });

  it('POST /auth/workspace to a workspace without a principal gives 404; to a member workspace switches', async () => {
    const me = await memberWithHome(s.t.db);
    const elsewhere = await memberWithHome(s.t.db);
    const session = await sessionFor(s.t, me);
    const denied = await api(s.app, 'POST', '/auth/workspace', {
      session,
      body: { workspaceId: elsewhere.workspaceId },
    });
    expect(denied.status).toBe(404);

    const second = await memberWithHome(s.t.db);
    await s.t.db
      .updateTable('principal')
      .set({ user_account_id: me.userAccountId })
      .where('id', '=', second.principalId)
      .execute();
    const ok = await api(s.app, 'POST', '/auth/workspace', {
      session,
      body: { workspaceId: second.workspaceId },
    });
    expect(ok.status).toBe(200);
    expect(sessionOf(ok).workspace.id).toBe(second.workspaceId);
    expect(sessionOf(ok).homeRoomId).toBe(second.homeRoomId);
    expect(sessionOf(ok).workspaces).toHaveLength(2);
    const sessions = await s.t.db
      .selectFrom('auth_session')
      .select('workspace_id')
      .where('user_account_id', '=', me.userAccountId)
      .execute();
    expect(sessions).toEqual([{ workspace_id: second.workspaceId }]);
  });
});
