import type { ConnectorAuth } from '@koinos/contracts';
import { startFakeJira, type FakeJira } from '@koinos/testkit';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createJiraConnector } from './connector.js';

let jira: FakeJira;
beforeAll(async () => {
  jira = await startFakeJira();
  jira.setIssue('CKO-1', {
    summary: 'Ship the demo',
    status: 'In Progress',
    statusCategory: 'indeterminate',
  });
  jira.setIssue('CKO-2', { summary: 'Done thing', status: 'Done', statusCategory: 'done' });
  jira.setIssue('CKO-3', { summary: 'Odd', status: 'Weird', statusCategory: 'unheard-of' });
  jira.setIssue('CKO-9', {
    summary: 'Secret',
    status: 'Open',
    statusCategory: 'new',
    visibleTo: ['other'],
  });
});
afterAll(async () => {
  await jira.close();
});

const SECRET = 'secret-user-token-do-not-log';
const auth = (
  over: Partial<Extract<ConnectorAuth, { kind: 'forge_user' }>> = {},
): ConnectorAuth => ({
  kind: 'forge_user',
  installationId: 'i',
  apiBaseUrl: jira.url,
  accountId: 'a',
  token: SECRET,
  ...over,
});
const signal = (): AbortSignal => new AbortController().signal;
const read = (key: string, a: ConnectorAuth = auth()) =>
  createJiraConnector().read({ op: 'issue.get', cloudId: 'c', issueKey: key }, a, signal());

describe('Jira connector issue.get', () => {
  it('reports read issue.get only', () => {
    expect(createJiraConnector().capabilities()).toEqual({
      send: [],
      read: ['issue.get'],
      reconcile: false,
    });
  });

  it('200 maps summary, status and statusCategory', async () => {
    expect(await read('CKO-1')).toEqual({
      kind: 'ok',
      issue: {
        key: 'CKO-1',
        summary: 'Ship the demo',
        status: 'In Progress',
        statusCategory: 'indeterminate',
        url: '/browse/CKO-1',
      },
    });
    const done = await read('CKO-2');
    expect(done.kind === 'ok' && done.issue.statusCategory).toBe('done');
    const odd = await read('CKO-3');
    expect(odd.kind === 'ok' && odd.issue.statusCategory).toBe('indeterminate');
  });

  it('404 and an issue the credential cannot see are not_found', async () => {
    expect(await read('CKO-404')).toEqual({ kind: 'not_found' });
    expect(await read('CKO-9')).toEqual({ kind: 'not_found' });
  });

  it('401 is failed auth_expired', async () => {
    jira.expireToken('expired-token');
    expect(await read('CKO-1', auth({ token: 'expired-token' }))).toEqual({
      kind: 'failed',
      reason: 'auth_expired',
    });
  });

  it('429 is failed rate_limited with Retry-After, 5xx is unavailable', async () => {
    jira.failIssues(429);
    expect(await read('CKO-1')).toEqual({
      kind: 'failed',
      reason: 'rate_limited',
      retryAfterMs: 7000,
    });
    jira.failIssues(503);
    expect(await read('CKO-1')).toEqual({ kind: 'failed', reason: 'unavailable' });
    jira.failIssues(403);
    expect(await read('CKO-1')).toEqual({ kind: 'not_found' });
    jira.failIssues(null);
  });

  it('a connection that fails never throws', async () => {
    expect(await read('CKO-1', auth({ apiBaseUrl: 'http://127.0.0.1:1' }))).toEqual({
      kind: 'failed',
      reason: 'unavailable',
    });
  });

  it('C-2 uses GET only', async () => {
    jira.requests.length = 0;
    await read('CKO-1');
    await read('CKO-404');
    expect(jira.requests.length).toBeGreaterThan(0);
    expect(jira.requests.every((r) => r.method === 'GET')).toBe(true);
  });

  it('C-5 the token and the issue text are absent from the captured log lines', async () => {
    const lines: string[] = [];
    const connector = createJiraConnector((e) => lines.push(JSON.stringify(e)));
    await connector.read({ op: 'issue.get', cloudId: 'c', issueKey: 'CKO-1' }, auth(), signal());
    expect(lines.length).toBe(1);
    expect(lines.join('\n')).not.toContain(SECRET);
    expect(lines.join('\n')).not.toContain('Ship the demo');
  });

  it('send and reconcile are placeholders until S6', async () => {
    const c = createJiraConnector();
    expect(
      await c.send(
        {
          actionId: 'a',
          operation: 'comment.create',
          target: { cloudId: 'c', issueKey: 'CKO-1' },
          audience: { issue: true },
          bodyMarkdown: 'x',
          bodyFingerprint: 'f',
          publisherAccountId: 'p',
        },
        auth(),
        signal(),
      ),
    ).toEqual({ kind: 'not_sent', reason: 'connect_failed' });
  });
});
