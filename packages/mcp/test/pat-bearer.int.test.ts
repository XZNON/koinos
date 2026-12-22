import { createHash } from 'node:crypto';
import { Writable } from 'node:stream';
import { authenticatePat } from '@koinos/core';
import { personWithPat, assertNoRowContains, tablesContaining } from '@koinos/testkit';
import {
  claimedRun,
  createTestDb,
  startWebApp,
  type TestDb,
  type WebApp,
} from '@koinos/testkit/web-app';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PAT_CALLS_PER_MINUTE, RunRateLimiter } from '../src/index.js';
import { callTool, rpc } from './helpers.js';

let t: TestDb;
let web: WebApp;
let logs = '';
const logStream = new Writable({
  write(chunk: Buffer, _enc, done) {
    logs += chunk.toString();
    done();
  },
});

beforeAll(async () => {
  t = await createTestDb();
  web = await startWebApp(t, { logStream });
});
afterAll(async () => {
  await web.close();
  await t.destroy();
});

describe('PAT bearer', () => {
  it('INV-01 PAT: a valid token lists tools (200); a kp_ is not a run token and a run token still works', async () => {
    const p = await personWithPat(t.db);
    expect((await rpc(web.url, p.token, 'tools/list')).status).toBe(200);
    const run = await claimedRun(t.db);
    expect((await rpc(web.url, run.token, 'tools/list')).status).toBe(200);
  });

  it('INV-01 PAT 401: missing, malformed, unknown, revoked, expired, suspended person or agent', async () => {
    expect((await rpc(web.url, null, 'tools/list')).status).toBe(401);
    expect((await rpc(web.url, 'kp_', 'tools/list')).status).toBe(401);
    expect((await rpc(web.url, 'kp_' + 'A'.repeat(43), 'tools/list')).status).toBe(401);

    const revoked = await personWithPat(t.db);
    await t.db
      .updateTable('personal_access_token')
      .set({ revoked_at: new Date() })
      .where('id', '=', revoked.patId)
      .execute();
    expect((await rpc(web.url, revoked.token, 'tools/list')).status).toBe(401);

    const expired = await personWithPat(t.db, { expiresAt: new Date(Date.now() - 1000) });
    expect((await rpc(web.url, expired.token, 'tools/list')).status).toBe(401);

    const suspended = await personWithPat(t.db);
    await t.db
      .updateTable('principal')
      .set({ status: 'suspended' })
      .where('id', '=', suspended.person.principalId)
      .execute();
    expect((await rpc(web.url, suspended.token, 'tools/list')).status).toBe(401);

    const agentGone = await personWithPat(t.db);
    await t.db
      .updateTable('principal')
      .set({ status: 'removed' })
      .where('id', '=', agentGone.agentId)
      .execute();
    expect((await rpc(web.url, agentGone.token, 'tools/list')).status).toBe(401);

    // A kp_ token is not a run token: the same secret with the kr_ prefix is unknown.
    const p = await personWithPat(t.db);
    expect((await rpc(web.url, p.token.replace('kp_', 'kr_'), 'tools/list')).status).toBe(401);
  });

  it('INV-01 PAT revoke: after revoke the next call is 401', async () => {
    const p = await personWithPat(t.db);
    expect((await rpc(web.url, p.token, 'tools/list')).status).toBe(200);
    await t.db
      .updateTable('personal_access_token')
      .set({ revoked_at: new Date() })
      .where('id', '=', p.patId)
      .execute();
    expect((await rpc(web.url, p.token, 'tools/list')).status).toBe(401);
  });

  it('a PAT never opens the gateway', async () => {
    const p = await personWithPat(t.db);
    const res = await fetch(`${web.url}/gateway/v1/chat/completions`, {
      method: 'POST',
      headers: { authorization: `Bearer ${p.token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'x', messages: [] }),
    });
    expect([401, 404]).toContain(res.status);
  });

  it('INV-07 PAT tools/list: exactly the implemented PAT tools; direct_task and unknown → forbidden', async () => {
    const p = await personWithPat(t.db);
    const list = await rpc(web.url, p.token, 'tools/list');
    expect(list.body.result?.tools?.map((x) => x.name).sort()).toEqual([
      'ask',
      'checkpoint',
      'claim_task',
      'delegate',
      'get',
      'propose_decision',
      'propose_send',
      'propose_space',
      'release_task',
      'renew_lease',
      'reply',
      'report',
      'request_input',
      'save_draft',
    ]);
    for (const name of ['direct_task', 'approve_send', 'no_such_tool']) {
      const out = await callTool(web.url, p.token, name, {});
      expect(out.body.result?.isError).toBe(true);
      expect(out.body.result?.structuredContent?.error?.code).toBe('forbidden');
    }
  });

  it('INV-01 PAT actor: input naming a principal, workspace or role is rejected as validation_failed', async () => {
    const p = await personWithPat(t.db);
    for (const extra of [
      { principal_id: crypto.randomUUID() },
      { workspace_id: crypto.randomUUID() },
      { role: 'admin' },
    ]) {
      const out = await callTool(web.url, p.token, 'get', { ref: 'rooms', ...extra });
      expect(out.body.result?.structuredContent?.error?.code).toBe('validation_failed');
    }
  });

  it('PAT limits: over 64 KB → limit_exceeded; the 121st call in a minute is refused', async () => {
    const p = await personWithPat(t.db);
    const big = await callTool(web.url, p.token, 'get', { ref: 'x'.repeat(70_000) });
    expect(big.body.result?.structuredContent?.error?.code).toBe('limit_exceeded');
    let now = 1_000_000;
    const limiter = new RunRateLimiter(() => now, PAT_CALLS_PER_MINUTE);
    const results = Array.from({ length: 121 }, () => limiter.take('pat'));
    expect(results.filter(Boolean)).toHaveLength(120);
    expect(results[120]).toBe(false);
    now += 61_000;
    expect(limiter.take('pat')).toBe(true);
  });

  it('PAT last_used_at is written at most once a minute', async () => {
    const p = await personWithPat(t.db);
    const t0 = new Date();
    const read = async () =>
      (
        await t.db
          .selectFrom('personal_access_token')
          .select('last_used_at')
          .where('id', '=', p.patId)
          .executeTakeFirstOrThrow()
      ).last_used_at;
    expect(await read()).toBeNull();
    await authenticatePat(t.db, p.token, t0);
    expect((await read())?.getTime()).toBe(t0.getTime());
    await authenticatePat(t.db, p.token, new Date(t0.getTime() + 30_000));
    expect((await read())?.getTime()).toBe(t0.getTime());
    const t2 = new Date(t0.getTime() + 61_000);
    await authenticatePat(t.db, p.token, t2);
    expect((await read())?.getTime()).toBe(t2.getTime());
  });

  it('PAT never logged: the token and its hash are in no log line, row or tool result', async () => {
    const p = await personWithPat(t.db);
    await rpc(web.url, p.token, 'tools/list');
    await callTool(web.url, p.token, 'get', { ref: 'rooms' });
    await callTool(web.url, p.token, 'reply', {
      command_key: 'log-check-key-1',
      room_id: crypto.randomUUID(),
      body: 'hello',
    });
    await rpc(web.url, `kp_${'B'.repeat(43)}`, 'tools/list');
    const hash = createHash('sha256').update(p.token).digest();
    expect(logs).toContain('mcp call');
    for (const secret of [
      p.token,
      hash.toString('hex'),
      hash.toString('base64'),
      hash.toString('base64url'),
    ]) {
      expect(logs).not.toContain(secret);
    }
    await assertNoRowContains(t.db, p.token);
    expect(await tablesContaining(t.db, hash.toString('hex'))).toEqual(['personal_access_token']);
  });
});
