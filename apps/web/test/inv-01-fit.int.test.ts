import { TEST_APP_ID, createFitSigner, startFakeJira } from '@koinos/testkit';
import { FORGE_ROUTES } from '@koinos/contracts';
import { memberWithHome } from '@koinos/testkit';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startForgeApp, type ForgeTestApp } from './forge-helpers.js';
import { api, commandKey, errorCode, posted, sessionFor, sessionOf, startApp } from './helpers.js';

let s: ForgeTestApp;

beforeAll(async () => {
  s = await startForgeApp({
    signer: await createFitSigner(),
    jira: await startFakeJira(),
    appId: TEST_APP_ID,
  });
});
afterAll(async () => {
  await s.close();
});

const SESSION = '/api/v1/auth/session';

describe('INV-01 Forge Invocation Tokens', () => {
  it('INV-01 forged, expired, wrong-aud and wrong-iss FITs → 401 with the JSON envelope', async () => {
    const other = await createFitSigner();
    const bad = [
      await other.sign(),
      await s.signer.sign({ expiresInSeconds: -60 }),
      await s.signer.sign({ audience: 'another-app' }),
      await s.signer.sign({ issuer: 'someone-else' }),
      'garbage',
    ];
    for (const token of bad) {
      const res = await s.fit('GET', SESSION, { token });
      expect(res.status).toBe(401);
      expect(errorCode(res)).toBe('unauthenticated');
    }
    const lifecycle = await s.fit('POST', FORGE_ROUTES.installed, { token: bad[1] as string });
    expect(lifecycle.status).toBe(401);
  });

  it('INV-01 under FIT, principalId and workspaceId in a POST body are ignored; the author is the FIT principal', async () => {
    const victim = await memberWithHome(s.t.db);
    const home = sessionOf(await s.fit('GET', SESSION, { fit: { installationId: 'inst-body' } }));
    const res = await s.fit('POST', `/api/v1/rooms/${home.homeRoomId}/messages`, {
      fit: { installationId: 'inst-body' },
      // No CSRF header and no Origin: FIT requests skip CSRF (06).
      body: {
        commandKey: commandKey(),
        body: 'hello',
        principalId: victim.principalId,
        workspaceId: victim.workspaceId,
      },
    });
    expect(res.status).toBe(201);
    expect(posted(res).message.author.id).toBe(home.actor.id);
    expect(home.actor.id).not.toBe(victim.principalId);
  });

  it('INV-01 an invalid Bearer with a valid cookie → 401 (no fallback)', async () => {
    const m = await memberWithHome(s.t.db);
    const cookie = `koinos_session=${await sessionFor(s.t, m)}`;
    expect((await s.fit('GET', SESSION, { cookie, token: 'garbage' })).status).toBe(401);
    const cookieOnly = await s.app.inject({ method: 'GET', url: SESSION, headers: { cookie } });
    expect(cookieOnly.statusCode).toBe(200);
  });

  it('a FIT without principal on /api/v1 → 401 unauthenticated', async () => {
    const res = await s.fit('GET', SESSION, { fit: { accountId: null } });
    expect(res.status).toBe(401);
    expect(errorCode(res)).toBe('unauthenticated');
  });

  it('X-Koinos-Act-As under FIT → 404', async () => {
    const res = await s.fit('GET', SESSION, {
      headers: { 'x-koinos-act-as': '0190aaaa-0000-7000-8000-000000000001' },
    });
    expect(res.status).toBe(404);
  });

  it('a FIT of an uninstalled installation → 403 installation_revoked', async () => {
    const fit = { installationId: 'inst-gone' };
    expect((await s.fit('GET', SESSION, { fit })).status).toBe(200);
    expect(
      (await s.fit('POST', FORGE_ROUTES.uninstalled, { fit: { ...fit, accountId: null } })).status,
    ).toBe(204);
    const res = await s.fit('GET', SESSION, { fit });
    expect(res.status).toBe(403);
    expect(errorCode(res)).toBe('installation_revoked');
  });

  it('ruling 14: no user token or a failed /myself creates nothing and answers 503 connector_unavailable', async () => {
    const countPrincipals = async (): Promise<number> =>
      (
        await s.t.db
          .selectFrom('principal')
          .select('id')
          .where('atlassian_account_id', '=', 'acc-no-name')
          .execute()
      ).length;
    const noToken = await s.fit('GET', SESSION, {
      fit: { installationId: 'inst-noname', accountId: 'acc-no-name' },
      userToken: null,
    });
    expect(noToken.status).toBe(503);
    expect(errorCode(noToken)).toBe('connector_unavailable');
    s.jira.failMyself(500);
    const failed = await s.fit('GET', SESSION, {
      fit: { installationId: 'inst-noname', accountId: 'acc-no-name' },
    });
    s.jira.failMyself(null);
    expect(failed.status).toBe(503);
    expect(await countPrincipals()).toBe(0);
    expect(
      (
        await s.fit('GET', SESSION, {
          fit: { installationId: 'inst-noname', accountId: 'acc-no-name' },
        })
      ).status,
    ).toBe(200);
  });
});

describe('Forge lifecycle routes', () => {
  const life = {
    accountId: null,
    installationId: 'inst-life',
    siteUrl: 'https://life.atlassian.net',
    cloudId: 'cloud-life',
  };

  it('installed is idempotent and creates one forge workspace named for the site host', async () => {
    expect((await s.fit('POST', FORGE_ROUTES.installed, { fit: life })).status).toBe(204);
    expect((await s.fit('POST', FORGE_ROUTES.installed, { fit: life })).status).toBe(204);
    const rows = await s.t.db
      .selectFrom('forge_installation as f')
      .innerJoin('workspace as w', 'w.id', 'f.workspace_id')
      .select(['w.name', 'w.origin'])
      .where('f.installation_id', '=', 'inst-life')
      .execute();
    expect(rows).toEqual([{ name: 'life.atlassian.net', origin: 'forge' }]);
  });

  it('installed without context claims is a no-op; the first UI request creates it lazily', async () => {
    const claims = {
      installationId: 'inst-lazy',
      accountId: null,
      cloudId: null,
      siteUrl: null,
    } as const;
    expect((await s.fit('POST', FORGE_ROUTES.installed, { fit: claims })).status).toBe(204);
    const none = await s.t.db
      .selectFrom('forge_installation')
      .select('installation_id')
      .where('installation_id', '=', 'inst-lazy')
      .execute();
    expect(none).toHaveLength(0);
  });

  it('uninstalled sets revoked_at, deletes sessions, and a second call is a no-op', async () => {
    const ws = (
      await s.t.db
        .selectFrom('forge_installation')
        .select('workspace_id')
        .where('installation_id', '=', 'inst-life')
        .executeTakeFirstOrThrow()
    ).workspace_id;
    const m = await memberWithHome(s.t.db, { workspaceId: ws });
    await sessionFor(s.t, m);
    expect((await s.fit('POST', FORGE_ROUTES.uninstalled, { fit: life })).status).toBe(204);
    const first = await s.t.db
      .selectFrom('forge_installation')
      .select('revoked_at')
      .where('installation_id', '=', 'inst-life')
      .executeTakeFirstOrThrow();
    expect(first.revoked_at).not.toBeNull();
    expect(
      await s.t.db
        .selectFrom('auth_session')
        .select('token_hash')
        .where('workspace_id', '=', ws)
        .execute(),
    ).toHaveLength(0);
    expect((await s.fit('POST', FORGE_ROUTES.uninstalled, { fit: life })).status).toBe(204);
    const second = await s.t.db
      .selectFrom('forge_installation')
      .select('revoked_at')
      .where('installation_id', '=', 'inst-life')
      .executeTakeFirstOrThrow();
    expect(second.revoked_at?.getTime()).toBe(first.revoked_at?.getTime());
  });

  it('a reinstall inside 30 days restores the same workspace; after 30 days it stays revoked', async () => {
    const before = await s.t.db
      .selectFrom('forge_installation')
      .select('workspace_id')
      .where('installation_id', '=', 'inst-life')
      .executeTakeFirstOrThrow();
    expect((await s.fit('POST', FORGE_ROUTES.installed, { fit: life })).status).toBe(204);
    const row = await s.t.db
      .selectFrom('forge_installation')
      .select(['workspace_id', 'revoked_at'])
      .where('installation_id', '=', 'inst-life')
      .executeTakeFirstOrThrow();
    expect(row.revoked_at).toBeNull();
    expect(row.workspace_id).toBe(before.workspace_id);

    await s.fit('POST', FORGE_ROUTES.uninstalled, { fit: life });
    await s.t.db
      .updateTable('forge_installation')
      .set({ revoked_at: new Date(Date.now() - 31 * 86_400_000) })
      .where('installation_id', '=', 'inst-life')
      .execute();
    const late = await s.fit('POST', FORGE_ROUTES.installed, { fit: life });
    expect(late.status).toBe(403);
    expect(errorCode(late)).toBe('installation_revoked');
  });

  it('tick answers 204 and caches the system token of a live installation', async () => {
    const fit = {
      accountId: null,
      installationId: 'inst-tick',
      siteUrl: 'https://tick.atlassian.net',
      cloudId: 'cloud-tick',
    } as const;
    await s.fit('POST', FORGE_ROUTES.installed, { fit });
    expect((await s.fit('POST', FORGE_ROUTES.tick, { fit, systemToken: 'sys-tok' })).status).toBe(
      204,
    );
    expect(s.cache.getSystem('inst-tick')).toBe('sys-tok');
  });
});

describe('Forge is off without FORGE_APP_ID', () => {
  it('FORGE_APP_ID unset → 404 on /forge/v1/* and on Bearer /api/v1', async () => {
    const off = await startApp();
    try {
      const token = await s.signer.sign();
      const bearer = await api(off.app, 'GET', '/auth/session', {
        headers: { authorization: `Bearer ${token}` },
      });
      expect(bearer.status).toBe(404);
      const life = await off.app.inject({
        method: 'POST',
        url: FORGE_ROUTES.installed,
        headers: { authorization: `Bearer ${token}` },
      });
      expect(life.statusCode).toBe(404);
    } finally {
      await off.close();
    }
  });
});
