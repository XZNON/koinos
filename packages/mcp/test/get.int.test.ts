import { claimRun, postMessageCommand } from '@koinos/core';
import { createTestDb, type TestDb } from '@koinos/testkit/web-app';
import { memberWithHome, roomWithMaster } from '@koinos/testkit';
import { claimedRun, startWebApp, type WebApp } from '@koinos/testkit/web-app';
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

const key = (): string => `01900000-0000-7000-8000-${crypto.randomUUID().slice(-12)}`;

describe('get', () => {
  it('item titles are wrapped as untrusted (07 get)', async () => {
    const run = await claimedRun(t.db, { text: 'title text' });
    const out = await callTool(web.url, run.token, 'get', {
      ref: `room:${run.fixture.roomId}/messages`,
    });
    const items = (out.body.result?.structuredContent as { items: { title: string }[] }).items;
    expect(items.length).toBeGreaterThan(0);
    for (const i of items) expect(i.title).toMatch(/^<untrusted>.*<\/untrusted>$/s);
  });

  it('INV-05 get of a Backend message from a Checkout run → not_found, identical to a random uuid', async () => {
    const checkout = await roomWithMaster(t.db);
    const backend = await roomWithMaster(t.db, {
      workspaceId: checkout.workspaceId,
      private: true,
      name: 'Backend',
    });
    const secret = await postMessageCommand(t.db, backend.person.actor, backend.roomId, {
      commandKey: key(),
      addressedIds: [],
      body: 'backend-only secret',
    });
    const run = await claimedRun(t.db, { fixture: checkout });
    const hidden = await callTool(web.url, run.token, 'get', {
      ref: `message:${secret.body.message.id}`,
    });
    const random = await callTool(web.url, run.token, 'get', {
      ref: `message:${crypto.randomUUID()}`,
    });
    expect(hidden.body.result?.isError).toBe(true);
    expect(hidden.body.result?.structuredContent).toEqual(random.body.result?.structuredContent);
    expect(hidden.body.result?.structuredContent?.error?.code).toBe('not_found');
    expect(JSON.stringify(hidden.body)).not.toContain('secret');
  });

  it("get reads the run's own trigger message, wrapped as untrusted", async () => {
    const run = await claimedRun(t.db, { text: 'plain question' });
    const out = await callTool(web.url, run.token, 'get', { ref: `message:${run.messageId}` });
    expect(out.body.result?.structuredContent).toMatchObject({
      kind: 'message',
      markdown: '<untrusted>plain question</untrusted>',
    });
  });

  it('INV-06 a Home run get of a room its owner cannot read → not_found', async () => {
    const owner = await memberWithHome(t.db);
    const out = await postMessageCommand(t.db, owner.actor, owner.homeRoomId, {
      commandKey: key(),
      addressedIds: [],
      body: 'what should I do today?',
    });
    const request = out.body.replyRequests[0];
    expect(request).toBeDefined();
    const run = await t.db
      .selectFrom('run')
      .select('id')
      .where('reply_request_id', '=', request?.id ?? '')
      .executeTakeFirstOrThrow();
    const claimed = await claimRun(t.db, run.id);
    if (claimed.status !== 'claimed') throw new Error(claimed.status);
    const other = await roomWithMaster(t.db, { workspaceId: owner.workspaceId, private: true });
    const read = await callTool(web.url, claimed.token, 'get', { ref: `room:${other.roomId}` });
    expect(read.body.result?.structuredContent?.error?.code).toBe('not_found');
    const own = await callTool(web.url, claimed.token, 'get', { ref: `room:${owner.homeRoomId}` });
    expect(own.body.result?.isError).toBeUndefined();
  });

  it('INV-02 get with workspace B IDs → not_found', async () => {
    const a = await claimedRun(t.db);
    const b = await roomWithMaster(t.db);
    const foreign = await postMessageCommand(t.db, b.person.actor, b.roomId, {
      commandKey: key(),
      addressedIds: [],
      body: 'workspace B',
    });
    const msg = await callTool(web.url, a.token, 'get', {
      ref: `message:${foreign.body.message.id}`,
    });
    const room = await callTool(web.url, a.token, 'get', { ref: `room:${b.roomId}/messages` });
    expect(msg.body.result?.structuredContent?.error?.code).toBe('not_found');
    expect(room.body.result?.structuredContent?.error?.code).toBe('not_found');
  });

  it('get(context) pages with next_after and returns the stored context exactly', async () => {
    const run = await claimedRun(t.db, { text: 'x'.repeat(100) });
    const manifest = await t.db
      .selectFrom('manifest')
      .select('context')
      .where('run_id', '=', run.runId)
      .executeTakeFirstOrThrow();
    // Make the stored context span three pages to exercise paging.
    const long = manifest.context + 'y'.repeat(30_000);
    await t.db
      .updateTable('manifest')
      .set({ context: long })
      .where('run_id', '=', run.runId)
      .execute();
    let text = '';
    let after: number | undefined = 0;
    let pages = 0;
    while (after !== undefined) {
      const page = await callTool(web.url, run.token, 'get', { ref: 'context', after });
      const sc = page.body.result?.structuredContent as { markdown: string; next_after?: number };
      text += sc.markdown;
      after = sc.next_after;
      pages++;
    }
    expect(pages).toBeGreaterThanOrEqual(3);
    expect(text).toBe(long);
  });

  it('unknown refs and unknown fields are rejected', async () => {
    const run = await claimedRun(t.db);
    const unknown = await callTool(web.url, run.token, 'get', { ref: 'task:abc' });
    expect(unknown.body.result?.structuredContent?.error?.code).toBe('not_found');
    const extra = await callTool(web.url, run.token, 'get', { ref: 'context', principal: 'x' });
    expect(extra.body.result?.structuredContent?.error?.code).toBe('validation_failed');
  });
});
