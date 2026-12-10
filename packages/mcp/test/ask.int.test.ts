import { claimRun, postMessageCommand } from '@koinos/core';
import { askRooms, type AskRooms } from '@koinos/testkit';
import { createTestDb, startWebApp, type TestDb, type WebApp } from '@koinos/testkit/web-app';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { callTool, rpc } from './helpers.js';

let t: TestDb;
let web: WebApp;
let r: AskRooms;
beforeAll(async () => {
  t = await createTestDb();
  web = await startWebApp(t);
  r = await askRooms(t.db);
});
afterAll(async () => {
  await web.close();
  await t.destroy();
});

const key = (): string => `01900000-0000-7000-8000-${crypto.randomUUID().slice(-12)}`;

async function frontendRun(actor: AskRooms['lead']['actor']) {
  const out = await postMessageCommand(t.db, actor, r.frontendId, {
    commandKey: key(),
    body: 'what do we need from Backend?',
    addressedIds: [r.masterAgentId],
  });
  const run = await t.db
    .selectFrom('run')
    .select(['id', 'read_only'])
    .where('reply_request_id', '=', out.body.replyRequests[0]?.id ?? '')
    .executeTakeFirstOrThrow();
  const claimed = await claimRun(t.db, run.id);
  if (claimed.status !== 'claimed') throw new Error(claimed.status);
  return { token: claimed.token, readOnly: run.read_only, runId: run.id };
}

describe('ask over MCP', () => {
  it('INV-04 a Frontend run: get of a Backend message is not_found, its ask to Backend succeeds, and a replay of the same JSON-RPC id makes one task (INV-24)', async () => {
    const { token } = await frontendRun(r.lead.actor);
    const read = await callTool(web.url, token, 'get', {
      ref: `message:${r.backendPrivateMessageId}`,
    });
    expect(read.body.result?.structuredContent?.error?.code).toBe('not_found');
    const args = { room_id: r.backendId, question: 'Which pagination do you use?' };
    const first = await callTool(web.url, token, 'ask', args, 77);
    expect(first.body.result?.isError).toBeUndefined();
    expect(first.body.result?.structuredContent).toMatchObject({ status: 'active' });
    const again = await callTool(web.url, token, 'ask', args, 77);
    expect(again.body.result?.structuredContent).toEqual(first.body.result?.structuredContent);
    const asks = await t.db
      .selectFrom('task')
      .select('id')
      .where('kind', '=', 'ask')
      .where('created_by', '=', r.masterAgentId)
      .execute();
    expect(asks).toHaveLength(1);
  });

  it('INV-06 ask is absent from a read-only run tools/list; a call → forbidden', async () => {
    await t.db
      .updateTable('run')
      .set({ state: 'completed', token_revoked_at: new Date() })
      .where('room_id', '=', r.frontendId)
      .where('state', 'in', ['starting', 'running'])
      .execute();
    await t.db
      .updateTable('reply_request')
      .set({ state: 'answered' })
      .where('room_id', '=', r.frontendId)
      .where('state', '=', 'running')
      .execute();
    const run = await frontendRun(r.editor.actor);
    expect(run.readOnly).toBe(true);
    const list = await rpc(web.url, run.token, 'tools/list');
    expect((list.body.result?.tools ?? []).map((x) => x.name)).not.toContain('ask');
    const call = await callTool(web.url, run.token, 'ask', {
      room_id: r.backendId,
      question: 'x',
    });
    expect(call.body.result?.isError).toBe(true);
  });
});
