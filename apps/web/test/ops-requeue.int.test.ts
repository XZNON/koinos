import {
  gatewayRunOutcomes,
  opsSummary,
  pausedMillis,
  cancelReplyRequestCommand,
  postMessageCommand,
  replyRequestDtos,
  resumeReplyRequest,
} from '@koinos/core';
import { claimedRun, createTestDb, type TestDb } from '@koinos/testkit/web-app';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

let t: TestDb;
beforeAll(async () => {
  t = await createTestDb();
});
afterAll(async () => {
  await t.destroy();
});

const key = (): string => `01900000-0000-7000-8000-${crypto.randomUUID().slice(-12)}`;

describe('ceiling re-queue, queue position, paused time and ops summary', () => {
  it('DN-12 a ceiling-stopped request re-queues for the next UTC day and starts again exactly once', async () => {
    const run = await claimedRun(t.db);
    await gatewayRunOutcomes(t.db, () => new Date('2026-12-10T15:00:00Z')).refuse(
      run.runId,
      'workspace',
    );
    const row = await t.db
      .selectFrom('reply_request')
      .selectAll()
      .where('id', '=', run.requestId)
      .executeTakeFirstOrThrow();
    expect(row.state).toBe('queued');
    expect(row.resume_at?.toISOString()).toBe('2026-12-11T00:05:00.000Z');
    const [dto] = await replyRequestDtos(t.db, row.workspace_id, [row]);
    expect(dto?.resumeAt).toBe('2026-12-11T00:05:00.000Z');
    const runs = () =>
      t.db.selectFrom('run').select('id').where('reply_request_id', '=', run.requestId).execute();
    expect(await runs()).toHaveLength(1);
    const job = await t.db
      .selectFrom('job')
      .select('run_at')
      .where('kind', '=', 'reply_request.resume')
      .executeTakeFirstOrThrow();
    expect(job.run_at.toISOString()).toBe('2026-12-11T00:05:00.000Z');

    expect(await resumeReplyRequest(t.db, run.requestId)).toBe(true);
    expect(await resumeReplyRequest(t.db, run.requestId)).toBe(false);
    expect(await runs()).toHaveLength(2);
  });

  it('a queued request shows its place in the agent queue', async () => {
    const run = await claimedRun(t.db);
    const second = await postMessageCommand(t.db, run.fixture.person.actor, run.fixture.roomId, {
      commandKey: key(),
      body: 'and another?',
      addressedIds: [run.fixture.masterAgentId],
    });
    // The first request is `running` (claimed), so the second is first in line.
    expect(second.body.replyRequests[0]?.queuePosition).toBe(1);
    const third = await postMessageCommand(t.db, run.fixture.person.actor, run.fixture.roomId, {
      commandKey: key(),
      body: 'one more?',
      addressedIds: [run.fixture.masterAgentId],
    });
    expect(third.body.replyRequests[0]?.queuePosition).toBe(2);
  });

  it('a request leaving the queue re-emits the later ones with their new queuePosition', async () => {
    const run = await claimedRun(t.db);
    const ask = (text: string) =>
      postMessageCommand(t.db, run.fixture.person.actor, run.fixture.roomId, {
        commandKey: key(),
        body: text,
        addressedIds: [run.fixture.masterAgentId],
      });
    const second = (await ask('two')).body.replyRequests[0];
    const third = (await ask('three')).body.replyRequests[0];
    expect([second?.queuePosition, third?.queuePosition]).toEqual([1, 2]);
    await cancelReplyRequestCommand(t.db, run.fixture.person.actor, second?.id ?? '', key());
    const events = await t.db
      .selectFrom('event')
      .select('payload')
      .where('subject_id', '=', third?.id ?? '')
      .where('kind', '=', 'reply_request.queued')
      .orderBy('seq', 'desc')
      .execute();
    const latest = events[0]?.payload as { replyRequest: { queuePosition: number } };
    expect(latest.replyRequest.queuePosition).toBe(1);
  });

  it('a daily-ceiling requeue of A puts B at #2', async () => {
    const run = await claimedRun(t.db);
    const b = (
      await postMessageCommand(t.db, run.fixture.person.actor, run.fixture.roomId, {
        commandKey: key(),
        body: 'later',
        addressedIds: [run.fixture.masterAgentId],
      })
    ).body.replyRequests[0];
    expect(b?.queuePosition).toBe(1);
    await gatewayRunOutcomes(t.db).refuse(run.runId, 'workspace');
    const events = await t.db
      .selectFrom('event')
      .select('payload')
      .where('subject_id', '=', b?.id ?? '')
      .where('kind', '=', 'reply_request.queued')
      .orderBy('seq', 'desc')
      .execute();
    const latest = events[0]?.payload as { replyRequest: { queuePosition: number } };
    expect(latest.replyRequest.queuePosition).toBe(2);
  });

  it('INV-20 paused time is derived from run.paused_provider and run.running events', async () => {
    const run = await claimedRun(t.db);
    const outcomes = gatewayRunOutcomes(t.db);
    await outcomes.pause(run.runId);
    await outcomes.pause(run.runId);
    await t.db
      .updateTable('event')
      .set({ created_at: new Date(Date.now() - 100_000) })
      .where('subject_id', '=', run.runId)
      .where('kind', '=', 'run.paused_provider')
      .execute();
    await outcomes.resume(run.runId);
    const paused = await pausedMillis(t.db, run.runId);
    expect(paused).toBeGreaterThan(99_000);
    expect(paused).toBeLessThan(110_000);
    const events = await t.db
      .selectFrom('event')
      .select('id')
      .where('subject_id', '=', run.runId)
      .where('kind', '=', 'run.paused_provider')
      .execute();
    expect(events).toHaveLength(1);
  });

  it('DN-18 ops summary: a member is forbidden; an admin sees only their own workspace scope and a global state', async () => {
    const run = await claimedRun(t.db);
    const member = { ...run.fixture.person.actor, isAdmin: false };
    const admin = { ...run.fixture.person.actor, isAdmin: true };
    await expect(opsSummary(t.db, member, { days: 7, killSwitch: false })).rejects.toMatchObject({
      code: 'forbidden',
    });
    const day = new Date(new Date().toISOString().slice(0, 10));
    await t.db
      .insertInto('spend_day')
      .values([
        {
          scope: `ws:${admin.workspaceId}`,
          day,
          ceiling_microusd: '5000000',
          spent_microusd: '1200000',
        },
        {
          scope: 'ws:00000000-0000-7000-8000-000000000001',
          day,
          ceiling_microusd: '5000000',
          spent_microusd: '999',
        },
        { scope: 'global', day, ceiling_microusd: '25000000', spent_microusd: '25000000' },
      ])
      .onConflict((oc) => oc.doNothing())
      .execute();
    const out = await opsSummary(t.db, admin, { days: 7, killSwitch: true });
    expect(out.spend).toHaveLength(1);
    expect(out.spend[0]).toMatchObject({ ceiling: 5_000_000, spent: 1_200_000 });
    expect(out.globalSpend).toEqual({ state: 'reached' });
    expect(out.killSwitch).toBe(true);
    expect(out.jobs.map((j) => j.lane).sort()).toEqual(['web', 'worker']);
    expect(JSON.stringify(out)).not.toContain('999');
  });
});
