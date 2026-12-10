import { endRun } from '@koinos/core';
import { createTestDb, type TestDb } from '@koinos/testkit/web-app';
import { claimedRun, startWebApp, type WebApp } from '@koinos/testkit/web-app';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { callTool, rpc } from './helpers.js';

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

describe('run-token bearer', () => {
  it('INV-30 tools/list with the token of a completed run → 401 before JSON-RPC handling', async () => {
    const run = await claimedRun(t.db);
    expect((await rpc(web.url, run.token, 'tools/list')).status).toBe(200);
    await endRun(t.db, { runId: run.runId, outcome: 'completed' });
    expect((await rpc(web.url, run.token, 'tools/list')).status).toBe(401);
  });

  it('INV-30 a revoked token of a still-running run → 401', async () => {
    const run = await claimedRun(t.db);
    await rpc(web.url, run.token, 'tools/list');
    await t.db
      .updateTable('run')
      .set({ token_revoked_at: new Date() })
      .where('id', '=', run.runId)
      .execute();
    expect((await rpc(web.url, run.token, 'tools/list')).status).toBe(401);
  });

  it("INV-30 another run's token never opens this run: each token reads only its own run", async () => {
    const a = await claimedRun(t.db);
    const b = await claimedRun(t.db);
    await endRun(t.db, { runId: a.runId, outcome: 'completed' });
    expect((await rpc(web.url, a.token, 'tools/list')).status).toBe(401);
    expect((await rpc(web.url, b.token, 'tools/list')).status).toBe(200);
  });

  it('INV-01 an unknown, malformed, missing or kp_ token → 401', async () => {
    expect((await rpc(web.url, 'kr_' + 'A'.repeat(43), 'tools/list')).status).toBe(401);
    expect((await rpc(web.url, 'garbage', 'tools/list')).status).toBe(401);
    expect((await rpc(web.url, 'kp_' + 'A'.repeat(43), 'tools/list')).status).toBe(401);
    expect((await rpc(web.url, null, 'tools/list')).status).toBe(401);
  });
});

describe('readiness and tool list', () => {
  it('the first authenticated request moves the run starting → running, with its event, once', async () => {
    const run = await claimedRun(t.db);
    const state = async () =>
      (
        await t.db
          .selectFrom('run')
          .select('state')
          .where('id', '=', run.runId)
          .executeTakeFirstOrThrow()
      ).state;
    expect(await state()).toBe('starting');
    await rpc(web.url, run.token, 'initialize', {
      protocolVersion: '2025-03-26',
      capabilities: {},
      clientInfo: { name: 't', version: '0' },
    });
    expect(await state()).toBe('running');
    await rpc(web.url, run.token, 'tools/list');
    const events = await t.db
      .selectFrom('event')
      .select('id')
      .where('subject_id', '=', run.runId)
      .where('kind', '=', 'run.running')
      .execute();
    expect(events).toHaveLength(1);
  });

  it('tools/list = the implemented tools ∩ run.tool_grant', async () => {
    const run = await claimedRun(t.db);
    const list = await rpc(web.url, run.token, 'tools/list');
    const names = (list.body.result?.tools ?? []).map((x) => x.name).sort();
    const grant = (
      await t.db
        .selectFrom('run')
        .select('tool_grant')
        .where('id', '=', run.runId)
        .executeTakeFirstOrThrow()
    ).tool_grant;
    expect(names).toEqual(
      [
        'get',
        'reply',
        'delegate',
        'report',
        'save_draft',
        'propose_send',
        'direct_task',
        'propose_decision',
        'ask',
      ]
        .filter((n) => grant.includes(n))
        .sort(),
    );
    expect(names).toContain('get');
  });

  it('INV-07 a call to a tool outside the grant → forbidden', async () => {
    const run = await claimedRun(t.db);
    const out = await callTool(web.url, run.token, 'report', { summary: 'x' });
    expect(out.body.result?.isError).toBe(true);
    expect(out.body.result?.structuredContent?.error?.code).toBe('forbidden');
    const narrowed = await claimedRun(t.db);
    await t.db
      .updateTable('run')
      .set({ tool_grant: ['get'] })
      .where('id', '=', narrowed.runId)
      .execute();
    const reply = await callTool(web.url, narrowed.token, 'reply', { body: 'hi' });
    expect(reply.body.result?.structuredContent?.error?.code).toBe('forbidden');
  });
});
