import { OpsSummaryDto } from '@koinos/contracts';
import { enqueue } from '@koinos/db';
import { memberWithHome } from '@koinos/testkit';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { api, errorCode, sessionFor, startApp, type TestApp } from './helpers.js';

let s: TestApp;
beforeAll(async () => {
  s = await startApp({
    spend: {
      workspaceCeilingMicrousd: 5_000_000,
      globalCeilingMicrousd: 25_000_000,
      killSwitch: true,
    },
  });
});
afterAll(async () => {
  await s.close();
});

describe('GET /ops/summary', () => {
  it('DN-18 admin → 200 with own workspace spend, one entry per lane and a global state only; a member → 403; ?days=40 → 400', async () => {
    const admin = await memberWithHome(s.t.db, { isAdmin: true });
    const member = await memberWithHome(s.t.db, { workspaceId: admin.workspaceId });
    const other = await memberWithHome(s.t.db);
    const day = new Date(new Date().toISOString().slice(0, 10));
    await s.t.db
      .insertInto('spend_day')
      .values([
        {
          scope: `ws:${admin.workspaceId}`,
          day,
          ceiling_microusd: '5000000',
          spent_microusd: '1200000',
        },
        {
          scope: `ws:${other.workspaceId}`,
          day,
          ceiling_microusd: '5000000',
          spent_microusd: '4242424',
        },
        { scope: 'global', day, ceiling_microusd: '25000000', spent_microusd: '7000000' },
      ])
      .execute();
    await enqueue(s.t.db, {
      lane: 'worker',
      kind: 'noop',
      workspaceId: admin.workspaceId,
      runAt: new Date(Date.now() - 90_000),
    });
    await enqueue(s.t.db, { lane: 'worker', kind: 'noop', workspaceId: other.workspaceId });

    const res = await api(s.app, 'GET', '/ops/summary', { session: await sessionFor(s.t, admin) });
    expect(res.status).toBe(200);
    const body = OpsSummaryDto.parse(res.body);
    expect(body.spend).toEqual([
      { day: day.toISOString().slice(0, 10), ceiling: 5_000_000, spent: 1_200_000, reserved: 0 },
    ]);
    expect(body.globalSpend).toEqual({ state: 'ok' });
    expect(body.killSwitch).toBe(true);
    expect(body.jobs.map((j) => j.lane).sort()).toEqual(['web', 'worker']);
    const worker = body.jobs.find((j) => j.lane === 'worker');
    expect(worker?.queued).toBe(1);
    expect(worker?.oldestQueuedAgeS).toBeGreaterThanOrEqual(90);
    const text = JSON.stringify(res.body);
    expect(text).not.toContain('4242424');
    expect(text).not.toContain('7000000');

    const denied = await api(s.app, 'GET', '/ops/summary', {
      session: await sessionFor(s.t, member),
    });
    expect(denied.status).toBe(403);
    expect(errorCode(denied)).toBe('forbidden');
    const bad = await api(s.app, 'GET', '/ops/summary?days=40', {
      session: await sessionFor(s.t, admin),
    });
    expect(bad.status).toBe(400);
  });
});
