import { memberWithHome } from '@koinos/testkit';
import { createHash } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  api,
  commandKey,
  passwordHash,
  sessionFor,
  startApp,
  PASSWORD,
  type TestApp,
  errorCode,
  posted,
} from './helpers.js';

let s: TestApp;

beforeAll(async () => {
  s = await startApp();
});
afterAll(async () => {
  await s.close();
});

describe('INV-01 the actor comes from the session cookie', () => {
  it('INV-01 principalId and workspaceId in the POST body are ignored; author is the session principal', async () => {
    const me = await memberWithHome(s.t.db);
    const other = await memberWithHome(s.t.db);
    const session = await sessionFor(s.t, me);
    const res = await api(s.app, 'POST', `/rooms/${me.homeRoomId}/messages`, {
      session,
      body: {
        commandKey: commandKey(),
        body: 'hello',
        principalId: other.principalId,
        authorPrincipalId: other.principalId,
        workspaceId: other.workspaceId,
        realPrincipalId: other.principalId,
      },
    });
    expect(res.status).toBe(201);
    expect(posted(res).message.author.id).toBe(me.principalId);
    expect(posted(res).message.realPrincipalId).toBe(me.principalId);
    const row = await s.t.db
      .selectFrom('message')
      .select(['workspace_id', 'author_principal_id'])
      .where('id', '=', posted(res).message.id)
      .executeTakeFirstOrThrow();
    expect(row).toEqual({ workspace_id: me.workspaceId, author_principal_id: me.principalId });
  });

  it('INV-01 missing, unknown, expired or signed-out session gives 401', async () => {
    const me = await memberWithHome(s.t.db);
    const url = `/rooms/${me.homeRoomId}`;
    expect((await api(s.app, 'GET', url)).status).toBe(401);
    expect((await api(s.app, 'GET', url, { session: 'not-a-real-token' })).status).toBe(401);

    const expired = await sessionFor(s.t, me);
    await s.t.db
      .updateTable('auth_session')
      .set({ expires_at: new Date(Date.now() - 1000) })
      .where('token_hash', '=', createHash('sha256').update(expired).digest())
      .execute();
    const res = await api(s.app, 'GET', url, { session: expired });
    expect(res.status).toBe(401);
    expect(errorCode(res)).toBe('unauthenticated');

    const live = await sessionFor(s.t, me);
    expect((await api(s.app, 'GET', url, { session: live })).status).toBe(200);
    expect((await api(s.app, 'POST', '/auth/sign-out', { session: live })).status).toBe(204);
    expect((await api(s.app, 'GET', url, { session: live })).status).toBe(401);
  });

  it('auth_session stores only the SHA-256 hash of the token', async () => {
    const email = 'hash-check@example.test';
    const me = await memberWithHome(s.t.db, { email, passwordHash: await passwordHash() });
    const res = await api(s.app, 'POST', '/auth/sign-in', { body: { email, password: PASSWORD } });
    expect(res.status).toBe(200);
    const token = res.cookies.find((c) => c.name === 'koinos_session')?.value as string;
    const rows = await s.t.db
      .selectFrom('auth_session')
      .selectAll()
      .where('user_account_id', '=', me.userAccountId)
      .execute();
    expect(rows).toHaveLength(1);
    expect(rows[0]?.token_hash.equals(createHash('sha256').update(token).digest())).toBe(true);
    expect(JSON.stringify(rows)).not.toContain(token);
  });

  it('the cookie is HttpOnly, SameSite=Lax, Path=/ and Secure unless disabled', async () => {
    const email = 'cookie-attrs@example.test';
    await memberWithHome(s.t.db, { email, passwordHash: await passwordHash() });
    const dev = await api(s.app, 'POST', '/auth/sign-in', { body: { email, password: PASSWORD } });
    expect(dev.cookies[0]).toMatchObject({ httpOnly: true, sameSite: 'Lax', path: '/' });
    expect(dev.cookies[0]?.secure).toBeFalsy();

    const prod = await startApp({ cookieSecure: true }, s.t);
    const res = await api(prod.app, 'POST', '/auth/sign-in', {
      body: { email, password: PASSWORD },
    });
    expect(res.cookies[0]).toMatchObject({
      httpOnly: true,
      secure: true,
      sameSite: 'Lax',
      path: '/',
    });
    await prod.close();
  });
});
