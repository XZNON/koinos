import {
  createTestDb,
  claimedRun,
  startWebApp,
  type TestDb,
  type WebApp,
} from '@koinos/testkit/web-app';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { callTool } from './helpers.js';

let t: TestDb;
let web: WebApp;
beforeAll(async () => {
  t = await createTestDb();
  web = await startWebApp(t);
});
afterAll(async () => {
  await web.close();
  await t.destroy();
});

const messagesOfRun = (runId: string) =>
  t.db.selectFrom('message').selectAll().where('run_id', '=', runId).execute();

describe('reply', () => {
  it('INV-05 reply writes only into the audience room, with reply_to_id = the request message, in its thread, with run_id set', async () => {
    const run = await claimedRun(t.db);
    const out = await callTool(web.url, run.token, 'reply', { body: 'the plan is X' });
    expect(out.body.result?.isError).toBeUndefined();
    const [message] = await messagesOfRun(run.runId);
    expect(message).toMatchObject({
      room_id: run.fixture.roomId,
      reply_to_id: run.messageId,
      thread_root_id: run.messageId,
      author_principal_id: run.fixture.masterAgentId,
      body: 'the plan is X',
    });
    const event = await t.db
      .selectFrom('event')
      .select('seq')
      .where('subject_id', '=', message?.id ?? '')
      .where('kind', '=', 'message.created')
      .executeTakeFirstOrThrow();
    expect(Number(message?.seq)).toBe(Number(event.seq));
    const state = await t.db
      .selectFrom('reply_request')
      .select('state')
      .where('id', '=', run.requestId)
      .executeTakeFirstOrThrow();
    expect(state.state).toBe('running');
  });

  it('INV-06 a reply with a room_id field → validation_failed, and nothing is written', async () => {
    const run = await claimedRun(t.db);
    const out = await callTool(web.url, run.token, 'reply', {
      body: 'x',
      room_id: crypto.randomUUID(),
    });
    expect(out.body.result?.structuredContent?.error?.code).toBe('validation_failed');
    expect(await messagesOfRun(run.runId)).toHaveLength(0);
  });

  it('INV-24 replaying tools/call with the same JSON-RPC id → one message', async () => {
    const run = await claimedRun(t.db);
    const first = await callTool(web.url, run.token, 'reply', { body: 'once' }, 'call-7');
    const again = await callTool(web.url, run.token, 'reply', { body: 'once' }, 'call-7');
    expect(again.body.result?.structuredContent).toEqual(first.body.result?.structuredContent);
    expect(await messagesOfRun(run.runId)).toHaveLength(1);
  });

  it('INV-24 the same id with another body → idempotency_mismatch', async () => {
    const run = await claimedRun(t.db);
    await callTool(web.url, run.token, 'reply', { body: 'first' }, 9);
    const other = await callTool(web.url, run.token, 'reply', { body: 'second' }, 9);
    expect(other.body.result?.structuredContent?.error?.code).toBe('idempotency_mismatch');
    expect(await messagesOfRun(run.runId)).toHaveLength(1);
  });

  it('INV-09 an agent reply activates nobody, even when it names the master', async () => {
    const run = await claimedRun(t.db);
    const before = await t.db.selectFrom('reply_request').select('id').execute();
    await callTool(web.url, run.token, 'reply', { body: `@${run.fixture.masterAgentId} again` });
    const after = await t.db.selectFrom('reply_request').select('id').execute();
    expect(after).toHaveLength(before.length);
  });

  it('INV-02 a reply cannot be written once the run has ended (token revoked)', async () => {
    const run = await claimedRun(t.db);
    await t.db
      .updateTable('run')
      .set({ token_revoked_at: new Date() })
      .where('id', '=', run.runId)
      .execute();
    const out = await callTool(web.url, run.token, 'reply', { body: 'late' });
    expect(out.status).toBe(401);
    expect(await messagesOfRun(run.runId)).toHaveLength(0);
  });
});
