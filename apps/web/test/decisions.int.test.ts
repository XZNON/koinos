import { createJiraConnector } from '@koinos/connectors';
import { ActionDto, DecisionDto, DecisionRevisionDto, HoldDto } from '@koinos/contracts';
import { connectorRegistry } from '@koinos/core';
import { decisionRooms, type DecisionRooms } from '@koinos/testkit';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { api, commandKey, errorCode, sessionFor, startApp, type TestApp } from './helpers.js';

let s: TestApp;
beforeAll(async () => {
  s = await startApp({ connectors: connectorRegistry([createJiraConnector()]) });
});
afterAll(async () => {
  await s.close();
});

const post = (session: string, path: string, body: unknown) =>
  api(s.app, 'POST', path, { session, body: { commandKey: commandKey(), ...(body as object) } });

async function proposed(r: DecisionRooms, key = 'api') {
  const res = await post(await sessionFor(s.t, r.proposer), `/rooms/${r.backendId}/decisions`, {
    key,
    value: 'v1',
    releaseScope: 'house',
    expectedHeadRevNo: 0,
  });
  return { res, rev: res.status === 201 ? DecisionRevisionDto.parse(res.body) : null };
}

describe('decision routes', () => {
  it('propose is 201 and a non-reader 404; approve: member 403, non-reader 404, stale head 409, authority 200, replay of a decided revision 409', async () => {
    const r = await decisionRooms(s.t.db);
    const { res, rev } = await proposed(r);
    expect(res.status).toBe(201);
    const id = rev?.id ?? '';
    const outsider = await post(
      await sessionFor(s.t, r.outsider),
      `/rooms/${r.backendId}/decisions`,
      { key: 'x', value: 'v', expectedHeadRevNo: 0 },
    );
    expect(outsider.status).toBe(404);
    const approve = `/decision-revisions/${id}/approve`;
    const member = await post(await sessionFor(s.t, r.proposer), approve, { expectedHeadRevNo: 0 });
    expect([member.status, errorCode(member)]).toEqual([403, 'forbidden']);
    const nonReader = await post(await sessionFor(s.t, r.outsider), approve, {
      expectedHeadRevNo: 0,
    });
    expect(nonReader.status).toBe(404);
    const authority = await sessionFor(s.t, r.authority);
    const stale = await post(authority, approve, { expectedHeadRevNo: 7 });
    expect([stale.status, errorCode(stale)]).toEqual([409, 'head_moved']);
    expect((await post(authority, approve, { expectedHeadRevNo: 0 })).status).toBe(200);
    const list = await api(s.app, 'GET', `/rooms/${r.frontendId}/decisions`, {
      session: await sessionFor(s.t, r.lead),
    });
    const items = (list.body as { items: unknown[] }).items.map((d) => DecisionDto.parse(d));
    expect(items[0]?.head?.status).toBe('approved');
    const again = await post(authority, approve, { expectedHeadRevNo: 0 });
    expect(errorCode(again)).toBe('conflict');
  });

  it('a malformed body is 400; a missing CSRF header is rejected', async () => {
    const r = await decisionRooms(s.t.db);
    const session = await sessionFor(s.t, r.authority);
    const bad = await api(s.app, 'POST', `/rooms/${r.backendId}/decisions`, {
      session,
      body: { commandKey: commandKey() },
    });
    expect(bad.status).toBe(400);
    const noCsrf = await api(s.app, 'POST', `/rooms/${r.backendId}/decisions`, {
      session,
      noCsrf: true,
      body: { commandKey: commandKey(), key: 'k', value: 'v', expectedHeadRevNo: 0 },
    });
    expect(noCsrf.status).toBeGreaterThanOrEqual(400);
  });
});

describe('hold routes', () => {
  it('place: 404 unreadable, 403 wrong role, 400 blank, 201 editor; backup clear: 400 blank, 403 wrong role, 200 with a reason', async () => {
    const r = await decisionRooms(s.t.db);
    const lead = await sessionFor(s.t, r.lead);
    const art = await post(lead, `/rooms/${r.frontendId}/artifacts`, {
      controlGeneration: 0,
      title: 't',
      body: 'b',
      basedOnDecisionRevisionIds: [],
      citesPublicationIds: [],
    });
    expect(art.status).toBe(201);
    const made = await post(lead, `/artifacts/${(art.body as { id: string }).id}/actions`, {
      controlGeneration: 0,
      connector: 'jira',
      operation: 'comment.create',
      target: { issueKey: 'CKO-1' },
      audience: { issue: true },
    });
    expect(made.status).toBe(201);
    const path = `/actions/${ActionDto.parse(made.body).id}/holds`;
    expect((await post(await sessionFor(s.t, r.outsider), path, { reason: 'x' })).status).toBe(404);
    expect((await post(lead, path, { reason: 'x' })).status).toBe(403);
    const editor = await sessionFor(s.t, r.editor);
    expect((await post(editor, path, { reason: '  ' })).status).toBe(400);
    const placed = await post(editor, path, { reason: 'wait' });
    expect(placed.status).toBe(201);
    const clear = `/holds/${HoldDto.parse(placed.body).id}/backup-clear`;
    const backup = await sessionFor(s.t, r.backup);
    expect((await post(backup, clear, { reason: ' ' })).status).toBe(400);
    expect((await post(editor, clear, { reason: 'ok' })).status).toBe(403);
    const cleared = await post(backup, clear, { reason: 'editor away' });
    expect(cleared.status).toBe(200);
    expect(HoldDto.parse(cleared.body)).toMatchObject({
      state: 'cleared',
      clearMode: 'backup_clear',
    });
  });
});
