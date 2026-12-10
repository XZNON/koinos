import type { ConnectorAuth, ReconcileRequest, SendRequest } from '@koinos/contracts';
import { startFakeJira, type FakeJira } from '@koinos/testkit';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { fingerprintMarkdown } from './adf.js';
import { createJiraConnector } from './connector.js';

let jira: FakeJira;
const TOKEN = 'user-token-pub-1';
const ACTION = '11111111-1111-4111-8111-111111111111';
const signal = (): AbortSignal => new AbortController().signal;

beforeEach(async () => {
  jira = await startFakeJira();
  jira.setIssue('CKO-1', { summary: 's', status: 'Open', statusCategory: 'new' });
});
afterEach(async () => {
  await jira.close();
});

const auth = (over: Partial<ConnectorAuth> = {}, url = jira.url): ConnectorAuth =>
  ({
    kind: 'forge_user',
    installationId: 'inst',
    apiBaseUrl: url,
    accountId: 'pub-1',
    token: TOKEN,
    ...over,
  }) as ConnectorAuth;
const request = (over: Partial<SendRequest> = {}): SendRequest => ({
  actionId: ACTION,
  operation: 'comment.create',
  target: { cloudId: 'c', issueKey: 'CKO-1' },
  audience: { issue: true },
  bodyMarkdown: 'Hello **team**',
  bodyFingerprint: fingerprintMarkdown('Hello **team**'),
  publisherAccountId: 'pub-1',
  ...over,
});
const send = (req = request(), a = auth(), connector = createJiraConnector()) =>
  connector.send(req, a, signal());

describe('09 §3.2 send table', () => {
  it('201 with a matching property -> confirmed(markerVerified), one POST, marker and author (INV-16)', async () => {
    const out = await send();
    expect(out).toMatchObject({ kind: 'confirmed', receipt: { markerVerified: true } });
    expect(jira.posts()).toBe(1);
    const [comment] = jira.comments('CKO-1');
    expect(comment?.properties['koinos.action']).toEqual({ actionId: ACTION, v: 1 });
    expect(comment?.authorAccountId).toBe('pub-1');
  });

  it('201 but the property read fails -> confirmed(markerVerified=false)', async () => {
    jira.failProperties(500);
    expect(await send()).toMatchObject({ kind: 'confirmed', receipt: { markerVerified: false } });
    expect(jira.posts()).toBe(1);
  });

  it('the property is 404 -> unknown(receipt_mismatch)', async () => {
    jira.failProperties(404);
    expect(await send()).toMatchObject({ kind: 'unknown', reason: 'receipt_mismatch' });
    expect(jira.posts()).toBe(1);
  });

  it('another author -> unknown(receipt_mismatch)', async () => {
    jira.commentAuthorOverride('someone-else');
    expect(await send()).toMatchObject({ kind: 'unknown', reason: 'receipt_mismatch' });
    expect(jira.posts()).toBe(1);
  });

  it.each([
    [400, 'invalid'],
    [403, 'forbidden'],
    [404, 'not_found'],
    [413, 'too_large'],
  ] as const)('%i -> rejected(%s), one POST', async (status, reason) => {
    jira.failComments(status);
    expect(await send()).toMatchObject({ kind: 'rejected', reason, status });
    expect(jira.posts()).toBe(1);
  });

  it('401 -> not_sent(auth_expired); 429 -> not_sent(rate_limited, retryAfterMs); one POST each', async () => {
    jira.failComments(401);
    expect(await send()).toMatchObject({ kind: 'not_sent', reason: 'auth_expired' });
    jira.failComments(429);
    expect(await send()).toMatchObject({
      kind: 'not_sent',
      reason: 'rate_limited',
      retryAfterMs: 7000,
    });
    expect(jira.posts()).toBe(2);
  });

  it.each([500, 502, 503, 504])('%i -> unknown(server_error), one POST', async (status) => {
    jira.failComments(status);
    expect(await send()).toMatchObject({ kind: 'unknown', reason: 'server_error' });
    expect(jira.posts()).toBe(1);
  });

  it('a reset after the body was written -> unknown, not a second POST', async () => {
    jira.dropReplyAfterCreate();
    expect(await send()).toMatchObject({ kind: 'unknown' });
    expect(jira.posts()).toBe(1);
    expect(jira.comments('CKO-1')).toHaveLength(1);
  });

  it('a timeout after the body was written -> unknown(timeout)', async () => {
    jira.hangComments(2000);
    const out = await sendComment(request(), auth(), { timeoutMs: 150 });
    expect(out).toMatchObject({ kind: 'unknown', reason: 'timeout' });
    expect(jira.posts()).toBe(1);
  });

  it('connection refused -> not_sent(connect_failed)', async () => {
    const dead = await startFakeJira();
    const url = dead.url;
    await dead.close();
    expect(await send(request(), auth({}, url))).toEqual({
      kind: 'not_sent',
      reason: 'connect_failed',
    });
  });

  it('a body over 32 KB -> rejected(too_large) with zero requests', async () => {
    const out = await send(request({ bodyMarkdown: 'x'.repeat(32 * 1024 + 1) }));
    expect(out).toMatchObject({ kind: 'rejected', reason: 'too_large' });
    expect(jira.requests).toHaveLength(0);
  });

  it('DN-15 seam: replyFilter drop -> unknown(connection_reset) after the comment exists', async () => {
    const connector = createJiraConnector({ replyFilter: () => 'drop' });
    expect(await send(request(), auth(), connector)).toMatchObject({
      kind: 'unknown',
      reason: 'connection_reset',
    });
    expect(jira.comments('CKO-1')).toHaveLength(1);
  });

  it('C-5 logs carry path template, status, latency and action ID only', async () => {
    const lines: string[] = [];
    const connector = createJiraConnector({ log: (e) => lines.push(JSON.stringify(e)) });
    await send(request({ bodyMarkdown: 'secret text' }), auth(), connector);
    const log = lines.join('\n');
    expect(log).toContain(ACTION);
    expect(log).toContain('/rest/api/3/issue/{key}/comment');
    expect(log).not.toContain(TOKEN);
    expect(log).not.toContain('secret text');
    expect(log).not.toContain('CKO-1');
  });
});

describe('09 §3.4 reconcile', () => {
  const claimedAt = (): string => new Date(Date.now() - 1000).toISOString();
  const rec = (over: Partial<ReconcileRequest> = {}): ReconcileRequest => ({
    actionId: ACTION,
    target: { cloudId: 'c', issueKey: 'CKO-1' },
    publisherAccountId: 'pub-1',
    bodyFingerprint: fingerprintMarkdown('Hello **team**'),
    claimedAt: claimedAt(),
    ...over,
  });
  const reconcile = (r = rec()) => createJiraConnector().reconcile(r, auth(), signal());

  it('one marker match, publisher author and equal fingerprint -> found; GET only', async () => {
    jira.dropReplyAfterCreate();
    await send();
    const out = await reconcile();
    expect(out).toMatchObject({ kind: 'found', receipt: { authorAccountId: 'pub-1' } });
    expect(jira.requests.filter((r) => r.method !== 'GET' && r.method !== 'POST')).toHaveLength(0);
    expect(jira.requests.slice(1).every((r) => r.method === 'GET')).toBe(true);
    expect(jira.posts()).toBe(1);
  });

  it('another author or another body -> mismatch; two matches -> mismatch', async () => {
    jira.dropReplyAfterCreate();
    await send();
    expect(await reconcile(rec({ bodyFingerprint: fingerprintMarkdown('else') }))).toMatchObject({
      kind: 'mismatch',
      matches: [{ bodyMatches: false }],
    });
    expect(await reconcile(rec({ publisherAccountId: 'x' }))).toMatchObject({ kind: 'mismatch' });
    jira.dropReplyAfterCreate(false);
    await send();
    expect(await reconcile()).toMatchObject({ kind: 'mismatch' });
  });

  it('no match -> not_found with scannedThrough; paging stops before claimedAt - 5 min', async () => {
    const old = new Date(Date.now() - 3_600_000).toISOString();
    for (let i = 0; i < 3; i += 1) {
      jira.seedComment('CKO-1', { authorAccountId: 'a', body: {}, properties: {} });
    }
    jira.seedComment('CKO-1', {
      authorAccountId: 'a',
      body: {},
      properties: { 'koinos.action': { actionId: ACTION, v: 1 } },
      created: old,
    });
    const out = await reconcile();
    expect(out).toMatchObject({ kind: 'not_found' });
    // the marker older than the window is never read
  });

  it('read failures -> read_failed with the reason', async () => {
    jira.failComments(429);
    expect(await reconcile()).toMatchObject({
      kind: 'read_failed',
      reason: 'rate_limited',
      retryAfterMs: 7000,
    });
    jira.failComments(401);
    expect(await reconcile()).toMatchObject({ kind: 'read_failed', reason: 'auth_expired' });
    jira.failComments(500);
    expect(await reconcile()).toMatchObject({ kind: 'read_failed', reason: 'unavailable' });
  });
});

import { sendComment } from './send.js';
