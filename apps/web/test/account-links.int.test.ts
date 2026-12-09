import {
  TEST_APP_ID,
  createFitSigner,
  forgeInstallationPair,
  memberWithHome,
  startFakeJira,
} from '@koinos/testkit';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startForgeApp, type ForgeTestApp } from './forge-helpers.js';
import {
  PASSWORD,
  api,
  commandKey,
  errorCode,
  passwordHash,
  sessionFor,
  sessionOf,
} from './helpers.js';

let s: ForgeTestApp;

beforeAll(async () => {
  s = await startForgeApp(
    { signer: await createFitSigner(), jira: await startFakeJira(), appId: TEST_APP_ID },
    { rateLimits: { authPerMinute: 1000, principalPerMinute: 1000 } },
  );
});
afterAll(async () => {
  await s.close();
});

const fitFor = (f: { installationId: string; accountId: string; siteUrl: string }) => ({
  installationId: f.installationId,
  accountId: f.accountId,
  siteUrl: f.siteUrl,
  cloudId: 'cloud-x',
});

async function newCode(fit: ReturnType<typeof fitFor>): Promise<string> {
  const res = await s.fit('POST', '/api/v1/account-links', {
    fit,
    body: { commandKey: commandKey() },
  });
  expect(res.status).toBe(201);
  return (res.body as { code: string }).code;
}

describe('POST /account-links', () => {
  it('returns the code, the /link URL and the expiry for the FIT principal', async () => {
    const { a } = await forgeInstallationPair(s.t.db);
    const res = await s.fit('POST', '/api/v1/account-links', {
      fit: fitFor(a),
      body: { commandKey: commandKey() },
    });
    expect(res.status).toBe(201);
    const body = res.body as { code: string; url: string; expiresAt: string };
    expect(body.url).toBe(`http://localhost:5173/link#${body.code}`);
    expect(new Date(body.expiresAt).getTime()).toBeGreaterThan(Date.now() + 9 * 60 * 1000);
    expect(new Date(body.expiresAt).getTime()).toBeLessThanOrEqual(
      Date.now() + 10 * 60 * 1000 + 5000,
    );
  });

  it('INV-24 replaying with the same commandKey returns the stored metadata without the code', async () => {
    const { a } = await forgeInstallationPair(s.t.db);
    const body = { commandKey: commandKey() };
    const first = await s.fit('POST', '/api/v1/account-links', { fit: fitFor(a), body });
    const again = await s.fit('POST', '/api/v1/account-links', { fit: fitFor(a), body });
    expect(again.status).toBe(201);
    expect(again.body).toEqual({ expiresAt: (first.body as { expiresAt: string }).expiresAt });
    expect(again.raw).not.toContain((first.body as { code: string }).code);
    const stored = await s.t.db.selectFrom('command_receipt').select('result').execute();
    expect(JSON.stringify(stored)).not.toContain((first.body as { code: string }).code);
  });

  it('a cookie request is 401 unauthenticated (FIT only)', async () => {
    const m = await memberWithHome(s.t.db);
    const res = await api(s.app, 'POST', '/account-links', {
      session: await sessionFor(s.t, m),
      body: { commandKey: commandKey() },
    });
    expect(res.status).toBe(401);
    expect(errorCode(res)).toBe('unauthenticated');
  });

  it('a person who already has an account gets 409 already_linked', async () => {
    const { a } = await forgeInstallationPair(s.t.db);
    const code = await newCode(fitFor(a));
    await api(s.app, 'POST', '/invitations/accept', {
      body: { token: code, email: `al-${commandKey()}@example.test`, password: PASSWORD },
    });
    const res = await s.fit('POST', '/api/v1/account-links', {
      fit: fitFor(a),
      body: { commandKey: commandKey() },
    });
    expect(res.status).toBe(409);
    expect(errorCode(res)).toBe('already_linked');
  });
});

describe('redeeming a link code', () => {
  it('INV-02 a linked account sees the same workspace standalone and nothing of another', async () => {
    const { a, b } = await forgeInstallationPair(s.t.db);
    const standalone = await memberWithHome(s.t.db, { passwordHash: await passwordHash() });
    const code = await newCode(fitFor(a));

    const accepted = await api(s.app, 'POST', '/invitations/accept', {
      body: { token: code, email: standalone.email, password: PASSWORD },
    });
    expect(accepted.status).toBe(200);
    const cookie = accepted.cookies.find((c) => c.name === 'koinos_session');
    expect(cookie).toBeDefined();
    const session = cookie?.value ?? '';
    const dto = sessionOf(accepted);
    expect(dto.workspace.id).toBe(a.workspaceId);
    expect(dto.workspace.origin).toBe('forge');
    expect(dto.actor.id).toBe(a.principalId);
    expect(dto.homeRoomId).toBe(a.homeRoomId);
    expect(dto.workspaces.map((w) => w.id).sort()).toEqual(
      [a.workspaceId, standalone.workspaceId].sort(),
    );

    const listed = sessionOf(await api(s.app, 'GET', '/auth/session', { session }));
    expect(listed.workspaces.map((w) => w.id)).toContain(a.workspaceId);

    const switched = await api(s.app, 'POST', '/auth/workspace', {
      session,
      body: { workspaceId: standalone.workspaceId },
    });
    expect(switched.status).toBe(200);
    const back = await api(s.app, 'POST', '/auth/workspace', {
      session,
      body: { workspaceId: a.workspaceId },
    });
    expect(back.status).toBe(200);

    const standaloneHome = await api(s.app, 'GET', `/rooms/${a.homeRoomId}`, { session });
    const fitHome = await s.fit('GET', `/api/v1/rooms/${a.homeRoomId}`, { fit: fitFor(a) });
    expect(standaloneHome.status).toBe(200);
    expect(fitHome.status).toBe(200);
    expect((standaloneHome.body as { id: string }).id).toBe((fitHome.body as { id: string }).id);

    // Nothing of installation B, which holds the same Atlassian account and an identical Home.
    const foreign = await api(s.app, 'GET', `/rooms/${b.homeRoomId}`, { session });
    expect(foreign.status).toBe(404);
    const refused = await api(s.app, 'POST', '/auth/workspace', {
      session,
      body: { workspaceId: b.workspaceId },
    });
    expect(refused.status).toBeGreaterThanOrEqual(400);
  });

  it('INV-01 principalId and workspaceId in the accept body are ignored; the code names the principal', async () => {
    const { a, b } = await forgeInstallationPair(s.t.db);
    const code = await newCode(fitFor(a));
    const res = await api(s.app, 'POST', '/invitations/accept', {
      body: {
        token: code,
        email: `inv-${commandKey()}@example.test`,
        password: PASSWORD,
        principalId: b.principalId,
        workspaceId: b.workspaceId,
      },
    });
    expect(res.status).toBe(200);
    expect(sessionOf(res).actor.id).toBe(a.principalId);
    const other = await s.t.db
      .selectFrom('principal')
      .select('user_account_id')
      .where('id', '=', b.principalId)
      .executeTakeFirstOrThrow();
    expect(other.user_account_id).toBeNull();
  });

  it('INV-01 a code cannot be redeemed twice for another account', async () => {
    const { a } = await forgeInstallationPair(s.t.db);
    const code = await newCode(fitFor(a));
    const first = await api(s.app, 'POST', '/invitations/accept', {
      body: { token: code, email: `one-${commandKey()}@example.test`, password: PASSWORD },
    });
    expect(first.status).toBe(200);
    const second = await api(s.app, 'POST', '/invitations/accept', {
      body: { token: code, email: `two-${commandKey()}@example.test`, password: PASSWORD },
    });
    expect(second.status).toBe(404);
  });

  it('accepts a code typed in lower case with Crockford aliases', async () => {
    const { a } = await forgeInstallationPair(s.t.db);
    const code = await newCode(fitFor(a));
    const typed = code.toLowerCase().replace(/0/g, 'o').replace(/1/g, 'i');
    const res = await api(s.app, 'POST', '/invitations/accept', {
      body: { token: typed, email: `case-${commandKey()}@example.test`, password: PASSWORD },
    });
    expect(res.status).toBe(200);
  });

  it('the 6th wrong code for one account in an hour is 429 rate_limited', async () => {
    const email = `wrong-${commandKey()}@example.test`;
    for (let i = 0; i < 5; i++) {
      const res = await api(s.app, 'POST', '/invitations/accept', {
        body: { token: `ABCDEFG${i}`, email, password: PASSWORD },
      });
      expect(res.status).toBe(404);
    }
    const sixth = await api(s.app, 'POST', '/invitations/accept', {
      body: { token: 'ABCDEFGH', email, password: PASSWORD },
    });
    expect(sixth.status).toBe(429);
    expect(errorCode(sixth)).toBe('rate_limited');
    const wait = Number(sixth.headers['retry-after']);
    expect(wait).toBeGreaterThan(3590);
    expect(wait).toBeLessThanOrEqual(3600);
  });

  it('preview accepts a lower-case code and Crockford aliases', async () => {
    const { a } = await forgeInstallationPair(s.t.db);
    const code = await newCode(fitFor(a));
    const typed = code.toLowerCase().replace(/0/g, 'o').replace(/1/g, 'l');
    for (const token of [code, typed]) {
      const res = await api(s.app, 'POST', '/invitations/preview', { body: { token } });
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ kind: 'account_link' });
    }
  });
});
