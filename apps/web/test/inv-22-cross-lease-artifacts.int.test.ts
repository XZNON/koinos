import { createJiraConnector } from '@koinos/connectors';
import { ArtifactDto, HandoffDto } from '@koinos/contracts';
import { connectorRegistry } from '@koinos/core';
import { sendRoom, type SendRoom } from '@koinos/testkit';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { api, commandKey, sessionFor, startApp, type TestApp } from './helpers.js';

let s: TestApp;
let r: SendRoom;
const sess: Record<string, string> = {};

beforeAll(async () => {
  s = await startApp({ connectors: connectorRegistry([createJiraConnector()]) });
  r = await sendRoom(s.t.db, { installation: true });
  sess.lead = await sessionFor(s.t, r.lead);
  sess.holder = await sessionFor(s.t, r.editor);
});
afterAll(async () => {
  await s.close();
});

const gen = async (): Promise<number> =>
  (
    await s.t.db
      .selectFrom('room')
      .select('control_generation')
      .where('id', '=', r.roomId)
      .executeTakeFirstOrThrow()
  ).control_generation;

const post = (path: string, who: string, body: unknown) =>
  api(s.app, 'POST', path, { session: sess[who]!, body });

async function draft(): Promise<ArtifactDto> {
  const res = await post(`/rooms/${r.roomId}/artifacts`, 'lead', {
    commandKey: commandKey(),
    controlGeneration: await gen(),
    title: 'D',
    body: 'v1',
  });
  expect(res.status).toBe(201);
  return ArtifactDto.parse(res.body);
}

const head = async (id: string): Promise<number> =>
  (
    await s.t.db
      .selectFrom('artifact')
      .select('head_rev_no')
      .where('id', '=', id)
      .executeTakeFirstOrThrow()
  ).head_rev_no;

type Call = (who: string, g: number) => Promise<{ status: number }>;

async function matrix(call: Call, finalOk: (status: number) => boolean): Promise<void> {
  const g0 = await gen();
  const o = await post('/handoffs', 'lead', {
    commandKey: commandKey(),
    kind: 'lease',
    roomId: r.roomId,
    toPrincipalId: r.editor.principalId,
    expectedGeneration: g0,
  });
  const h = HandoffDto.parse(o.body);
  await post(`/handoffs/${h.id}/accept`, 'holder', {
    commandKey: commandKey(),
    expectedGeneration: g0,
  });
  const g1 = await gen();
  expect((await call('lead', g1)).status).toBe(403);
  expect((await call('holder', g0)).status).toBe(409);
  expect((await call('holder', g1)).status).toBeLessThan(300);
  await post(`/handoffs/${h.id}/return`, 'holder', { commandKey: commandKey() });
  const g2 = await gen();
  expect((await call('holder', g2)).status).toBe(403);
  expect((await call('lead', g1)).status).toBe(409);
  expect(finalOk((await call('lead', g2)).status)).toBe(true);
}

describe('INV-22 cross-lease matrix: artifact G routes', () => {
  it('POST /artifacts/:id/revisions', async () => {
    const a = await draft();
    await matrix(
      async (who, g) =>
        post(`/artifacts/${a.id}/revisions`, who, {
          commandKey: commandKey(),
          controlGeneration: g,
          baseRevNo: await head(a.id),
          body: `v${g}`,
        }),
      (st) => st < 300,
    );
  });

  it('POST /artifacts/:id/actions (the last proposal may be a conflict, never stale or forbidden)', async () => {
    const a = await draft();
    await matrix(
      (who, g) =>
        post(`/artifacts/${a.id}/actions`, who, {
          commandKey: commandKey(),
          controlGeneration: g,
          connector: 'jira',
          operation: 'comment.create',
          target: { issueKey: 'CKO-1' },
          audience: { issue: true },
        }),
      (st) => st < 300 || st === 409,
    );
  });
});
