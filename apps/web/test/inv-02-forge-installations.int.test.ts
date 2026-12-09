import { TEST_APP_ID, createFitSigner, startFakeJira } from '@koinos/testkit';
import { forgeInstallationPair } from '@koinos/testkit';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startForgeApp, type ForgeTestApp } from './forge-helpers.js';
import { commandKey, sessionOf } from './helpers.js';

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

const RANDOM = '0190aaaa-0000-7000-8000-000000000001';

describe('INV-02 two Forge installations', () => {
  it('INV-02 FITs of two installations create two forge workspaces; the same accountId yields two distinct principals', async () => {
    const a = sessionOf(
      await s.fit('GET', '/api/v1/auth/session', {
        fit: { installationId: 'site-a', siteUrl: 'https://a.atlassian.net', cloudId: 'ca' },
      }),
    );
    const b = sessionOf(
      await s.fit('GET', '/api/v1/auth/session', {
        fit: { installationId: 'site-b', siteUrl: 'https://b.atlassian.net', cloudId: 'cb' },
      }),
    );
    expect(a.workspace.id).not.toBe(b.workspace.id);
    expect(a.workspace.origin).toBe('forge');
    expect(a.workspace.name).toBe('a.atlassian.net');
    expect(b.workspace.name).toBe('b.atlassian.net');
    expect(a.actor.id).not.toBe(b.actor.id);
    expect(a.homeRoomId).not.toBe(b.homeRoomId);
  });

  it("INV-02 a FIT of installation A gets 404 for B's room, messages, events and POST message, identical to a random UUID", async () => {
    const { a, b } = await forgeInstallationPair(s.t.db);
    const fitA = {
      installationId: a.installationId,
      accountId: a.accountId,
      siteUrl: a.siteUrl,
      cloudId: 'cloud-a',
    };
    for (const [method, suffix] of [
      ['GET', ''],
      ['GET', '/messages'],
      ['GET', '/events'],
      ['POST', '/messages'],
    ] as const) {
      const body = method === 'POST' ? { body: { commandKey: commandKey(), body: 'x' } } : {};
      const foreign = await s.fit(method, `/api/v1/rooms/${b.homeRoomId}${suffix}`, {
        fit: fitA,
        ...body,
      });
      const missing = await s.fit(method, `/api/v1/rooms/${RANDOM}${suffix}`, {
        fit: fitA,
        ...body,
      });
      expect(foreign.status).toBe(404);
      expect(foreign.status).toBe(missing.status);
      expect(foreign.body).toEqual(missing.body);
    }
  });

  it("INV-02 GET /auth/session under FIT A returns workspace A and A's homeRoomId", async () => {
    const { a, b } = await forgeInstallationPair(s.t.db);
    const res = sessionOf(
      await s.fit('GET', '/api/v1/auth/session', {
        fit: { installationId: a.installationId, accountId: a.accountId, siteUrl: a.siteUrl },
      }),
    );
    expect(res.workspace.id).toBe(a.workspaceId);
    expect(res.homeRoomId).toBe(a.homeRoomId);
    expect(res.homeRoomId).not.toBe(b.homeRoomId);
    expect(res.workspaces.map((w) => w.id)).toEqual([a.workspaceId]);
  });

  it("DN-2 a site host equal to a standalone workspace's name still creates a new forge workspace", async () => {
    const standalone = await s.t.db
      .insertInto('workspace')
      .values({ name: 'dn2.atlassian.net', origin: 'standalone' })
      .returning('id')
      .executeTakeFirstOrThrow();
    const res = sessionOf(
      await s.fit('GET', '/api/v1/auth/session', {
        fit: { installationId: 'dn2', siteUrl: 'https://dn2.atlassian.net', cloudId: 'dn2' },
      }),
    );
    expect(res.workspace.id).not.toBe(standalone.id);
    expect(res.workspace.origin).toBe('forge');
  });
});
