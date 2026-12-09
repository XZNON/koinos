import { createJiraConnector } from '@koinos/connectors';
import { connectorRegistry } from '@koinos/core';
import {
  TEST_APP_ID,
  assertNoRowContains,
  createFitSigner,
  memberWithHome,
  startFakeJira,
  type FakeJira,
} from '@koinos/testkit';
import { Writable } from 'node:stream';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startForgeApp, userTokenFor, type ForgeTestApp } from './forge-helpers.js';
import { api, errorCode, passwordHash, sessionFor } from './helpers.js';

let s: ForgeTestApp;
let bare: ForgeTestApp;
let jira: FakeJira;

const SITE = 'https://jira-read.atlassian.net';
const fit = { installationId: 'jira-read', siteUrl: SITE, cloudId: 'cloud-jira-read' };
const SUMMARY = 'Unique summary text 7f3a9c that must never be stored';
const limits = { rateLimits: { authPerMinute: 1000, principalPerMinute: 1000 } };

beforeAll(async () => {
  jira = await startFakeJira();
  jira.setIssue('CKO-1', {
    summary: SUMMARY,
    status: 'In Progress',
    statusCategory: 'indeterminate',
  });
  jira.setIssue('CKO-2', {
    summary: 'Hidden from account-1',
    status: 'Open',
    statusCategory: 'new',
    visibleTo: [userTokenFor('someone-else')],
  });
  const kit = { signer: await createFitSigner(), jira, appId: TEST_APP_ID };
  s = await startForgeApp(kit, {
    connectors: connectorRegistry([createJiraConnector()]),
    ...limits,
  });
  // The default test registry is empty (C-4).
  bare = await startForgeApp(kit, limits, s.t);
});
afterAll(async () => {
  await bare.app.close();
  await s.close();
});

const get = (key: string, o: { accountId?: string } = {}) =>
  s.fit('GET', `/api/v1/jira/issues/${key}`, { fit: { ...fit, ...o } });

describe('GET /jira/issues/:key', () => {
  it('a FIT viewer gets the issue under their own token, with the site URL and readAt', async () => {
    const res = await get('CKO-1');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      key: 'CKO-1',
      summary: SUMMARY,
      status: 'In Progress',
      statusCategory: 'indeterminate',
      url: `${SITE}/browse/CKO-1`,
    });
    expect(typeof (res.body as { readAt: string }).readAt).toBe('string');
    expect(res.headers['cache-control']).toBe('no-store');
  });

  it('a Forge viewer without permission gets 404, the same as a missing issue', async () => {
    const hidden = await get('CKO-2');
    const missing = await get('CKO-404');
    expect(hidden.status).toBe(404);
    expect(missing.status).toBe(404);
    expect(hidden.body).toEqual(missing.body);
  });

  it('a cookie viewer of the Forge workspace gets {key, url, available: false} and Jira is not called', async () => {
    const first = await get('CKO-1'); // creates the installation and principal
    expect(first.status).toBe(200);
    const inst = await s.t.db
      .selectFrom('forge_installation')
      .select('workspace_id')
      .where('installation_id', '=', fit.installationId)
      .executeTakeFirstOrThrow();
    const principal = await s.t.db
      .selectFrom('principal')
      .select('id')
      .where('workspace_id', '=', inst.workspace_id)
      .where('atlassian_account_id', '=', 'account-1')
      .executeTakeFirstOrThrow();
    const m = await memberWithHome(s.t.db, { workspaceId: inst.workspace_id });
    // A standalone session of a member of the Forge workspace (the linked-account case).
    const session = await sessionFor(s.t, {
      userAccountId: m.userAccountId,
      workspaceId: inst.workspace_id,
      principalId: m.principalId,
    });
    expect(principal.id).not.toBe(m.principalId);
    jira.requests.length = 0;
    const res = await api(s.app, 'GET', '/jira/issues/CKO-1', { session });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ key: 'CKO-1', url: `${SITE}/browse/CKO-1`, available: false });
    expect(jira.requests).toEqual([]);
  });

  it('C-4 a standalone workspace gets 422 connector_unavailable', async () => {
    const m = await memberWithHome(s.t.db, { passwordHash: await passwordHash() });
    const session = await sessionFor(s.t, m);
    jira.requests.length = 0;
    const res = await api(s.app, 'GET', '/jira/issues/CKO-1', { session });
    expect(res.status).toBe(422);
    expect(errorCode(res)).toBe('connector_unavailable');
    expect(jira.requests).toEqual([]);
  });

  it('C-4 the default test registry is empty: a Forge viewer gets 422 and the other suites run with it', async () => {
    const res = await bare.fit('GET', '/api/v1/jira/issues/CKO-1', { fit });
    expect(res.status).toBe(422);
    expect(errorCode(res)).toBe('connector_unavailable');
    expect(
      (await bare.fit('GET', '/api/v1/auth/session', { fit: { ...fit, accountId: 'account-1' } }))
        .status,
    ).toBe(200);
  });

  it('a key that is not an issue key is 400', async () => {
    expect((await get('not-a-key')).status).toBe(400);
  });

  it('Jira failing is 503 connector_unavailable; rate limiting says so', async () => {
    jira.failIssues(503);
    const down = await get('CKO-1');
    expect(down.status).toBe(503);
    expect(errorCode(down)).toBe('connector_unavailable');
    jira.failIssues(429);
    const limited = await get('CKO-1');
    expect(limited.status).toBe(503);
    expect(limited.body).toMatchObject({
      error: {
        code: 'connector_unavailable',
        details: { reason: 'rate_limited', retryAfterMs: 7000 },
      },
    });
    jira.failIssues(null);
  });

  it('a Jira 401 evicts the cached user token', async () => {
    const accountId = 'account-evict';
    const res0 = await get('CKO-1', { accountId });
    expect(res0.status).toBe(200);
    expect(s.cache.getUser(fit.installationId, accountId)).toBe(userTokenFor(accountId));
    jira.expireToken(userTokenFor(accountId));
    const res = await get('CKO-1', { accountId });
    expect(res.status).toBe(503);
    expect(s.cache.getUser(fit.installationId, accountId)).toBeUndefined();
  });

  it('DN-11 after reads, the issue text and the user token appear in no table row', async () => {
    expect((await get('CKO-1', { accountId: 'account-dn11' })).status).toBe(200);
    await assertNoRowContains(s.t.db, SUMMARY);
    await assertNoRowContains(s.t.db, userTokenFor('account-dn11'));
  });

  it('DN-11 the user token, the issue text and the link code are absent from the log stream', async () => {
    const lines: string[] = [];
    const logStream = new Writable({
      write(chunk, _enc, done) {
        lines.push(String(chunk));
        done();
      },
    });
    const logged = await startForgeApp(
      { signer: await createFitSigner(), jira, appId: TEST_APP_ID },
      {
        logLevel: 'info',
        logStream,
        connectors: connectorRegistry([createJiraConnector()]),
        ...limits,
      },
      s.t,
    );
    const accountId = 'account-log';
    expect(
      (
        await logged.fit('GET', '/api/v1/jira/issues/CKO-1', {
          fit: { ...fit, accountId },
          headers: { 'x-forge-oauth-user': userTokenFor(accountId) },
        })
      ).status,
    ).toBe(200);
    const link = await logged.fit('POST', '/api/v1/account-links', {
      fit: { ...fit, accountId },
      body: { commandKey: '01900000-0000-7000-8000-00000000d11d' },
    });
    await logged.app.close();
    const out = lines.join('');
    expect(out).toContain('"route":"/api/v1/jira/issues/:key"');
    expect(out).not.toContain(userTokenFor(accountId));
    expect(out).not.toContain(SUMMARY);
    expect(out).not.toContain((link.body as { code: string }).code);
  });
});
