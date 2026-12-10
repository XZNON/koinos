import { createTestDb, type TestDb } from '@koinos/db/testing';
import { roomWithMaster, type RoomWithMaster } from '@koinos/testkit';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { KoinosError } from '../errors.js';
import { endRun } from '../runs/end.js';
import { cancelReplyRequestCommand, retryReplyRequestCommand } from './reply-requests.js';
import { postMessage, postMessageCommand } from './messages.js';
import { withTx } from '@koinos/db';

let t: TestDb;

beforeAll(async () => {
  t = await createTestDb();
});
afterAll(async () => {
  await t.destroy();
});

const key = (): string => `01900000-0000-7000-8000-${crypto.randomUUID().slice(-12)}`;
const body = (text: string, addressedIds: string[] = []) => ({
  commandKey: key(),
  body: text,
  addressedIds,
});

async function codeOf(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (err) {
    return err instanceof KoinosError ? err.code : 'other';
  }
  return 'none';
}

const counts = async (roomId: string) => ({
  requests: (
    await t.db.selectFrom('reply_request').select('id').where('room_id', '=', roomId).execute()
  ).length,
  runs: (await t.db.selectFrom('run').select('id').where('room_id', '=', roomId).execute()).length,
});
const startJobs = async (): Promise<number> =>
  (await t.db.selectFrom('job').select('id').where('kind', '=', 'run.start').execute()).length;

describe('reply requests', () => {
  let f: RoomWithMaster;
  beforeAll(async () => {
    f = await roomWithMaster(t.db);
  });

  it('INV-09 an unaddressed message in roomWithMaster creates no reply_request, run or job', async () => {
    const jobsBefore = await startJobs();
    await postMessageCommand(t.db, f.person.actor, f.roomId, body('just talking'));
    expect(await counts(f.roomId)).toEqual({ requests: 0, runs: 0 });
    expect(await startJobs()).toBe(jobsBefore);
  });

  it('INV-30 an @mention creates a queued reply_request, a run with token_hash NULL and one run.start job', async () => {
    const jobsBefore = await startJobs();
    const out = await postMessageCommand(
      t.db,
      f.person.actor,
      f.roomId,
      body('@master?', [f.masterAgentId]),
    );
    const [rr] = out.body.replyRequests;
    expect(rr).toMatchObject({
      state: 'queued',
      readOnly: false,
      requestedBy: f.person.principalId,
    });
    expect(out.body.message.addressedIds).toEqual([f.masterAgentId]);
    const run = await t.db
      .selectFrom('run')
      .selectAll()
      .where('reply_request_id', '=', rr?.id ?? '')
      .executeTakeFirstOrThrow();
    expect(run).toMatchObject({
      state: 'queued',
      token_hash: null,
      audience_room_id: f.roomId,
      acting_for_principal_id: f.person.principalId,
      agent_definition_id: f.masterDefinitionId,
    });
    expect(await startJobs()).toBe(jobsBefore + 1);
    const ev = await t.db
      .selectFrom('event')
      .select('kind')
      .where('subject_id', '=', rr?.id ?? '')
      .execute();
    expect(ev.map((e) => e.kind)).toEqual(['reply_request.queued']);
  });

  it('a second mention of the same agent queues without a run until the first ends; the ending transaction creates the next run and job', async () => {
    const g = await roomWithMaster(t.db);
    const first = await postMessageCommand(
      t.db,
      g.person.actor,
      g.roomId,
      body('one', [g.masterAgentId]),
    );
    const second = await postMessageCommand(
      t.db,
      g.person.actor,
      g.roomId,
      body('two', [g.masterAgentId]),
    );
    const [r1] = first.body.replyRequests;
    const [r2] = second.body.replyRequests;
    const runsOf = (id: string) =>
      t.db.selectFrom('run').select(['id', 'state']).where('reply_request_id', '=', id).execute();
    expect(await runsOf(r1?.id ?? '')).toHaveLength(1);
    expect(await runsOf(r2?.id ?? '')).toHaveLength(0);
    const [run1] = await runsOf(r1?.id ?? '');
    await withTx(t.db, async (tx) => {
      await tx
        .updateTable('reply_request')
        .set({ state: 'running' })
        .where('id', '=', r1?.id ?? '')
        .execute();
      await tx
        .updateTable('run')
        .set({ state: 'starting', token_hash: Buffer.from('h'), control_generation: 0 })
        .where('id', '=', run1?.id ?? '')
        .execute();
    });
    await endRun(t.db, { runId: run1?.id ?? '', outcome: 'failed', error: 'nonzero_exit' });
    const next = await runsOf(r2?.id ?? '');
    expect(next).toHaveLength(1);
    expect(next[0]?.state).toBe('queued');
    const jobs = await t.db
      .selectFrom('job')
      .select('payload')
      .where('dedupe_key', '=', `run.start:${next[0]?.id}`)
      .execute();
    expect(jobs).toHaveLength(1);
  });

  it('20 concurrent mentions never violate reply_request_running_uq, and there is one live run per pair', async () => {
    const g = await roomWithMaster(t.db);
    const results = await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        postMessageCommand(t.db, g.person.actor, g.roomId, body(`m${i}`, [g.masterAgentId])),
      ),
    );
    expect(results.every((r) => r.status === 201)).toBe(true);
    const c = await counts(g.roomId);
    expect(c.requests).toBe(20);
    expect(c.runs).toBe(1);
  });

  it('cancel of your own queued request → cancelled; someone else’s → forbidden; a request that is not queued → conflict', async () => {
    const g = await roomWithMaster(t.db, { extraMembers: 1 });
    const other = g.extraMembers[0]?.actor;
    if (!other) throw new Error('fixture');
    const out = await postMessageCommand(
      t.db,
      g.person.actor,
      g.roomId,
      body('q', [g.masterAgentId]),
    );
    const [rr] = out.body.replyRequests;
    const id = rr?.id ?? '';
    expect(await codeOf(cancelReplyRequestCommand(t.db, other, id, key()))).toBe('forbidden');
    const done = await cancelReplyRequestCommand(t.db, g.person.actor, id, key());
    expect(done.body.state).toBe('cancelled');
    expect(await codeOf(cancelReplyRequestCommand(t.db, g.person.actor, id, key()))).toBe(
      'conflict',
    );
    const run = await t.db
      .selectFrom('run')
      .selectAll()
      .where('reply_request_id', '=', id)
      .executeTakeFirstOrThrow();
    expect(run).toMatchObject({ state: 'failed', error: 'superseded' });
    expect(run.token_revoked_at).not.toBeNull();
    const kinds = await t.db
      .selectFrom('event')
      .select('kind')
      .where('subject_id', 'in', [run.id, id])
      .orderBy('seq')
      .execute();
    expect(kinds.map((e) => e.kind)).toEqual([
      'reply_request.queued',
      'run.failed',
      'reply_request.cancelled',
    ]);
  });

  it('retry of a failed request → a new request; a request that is not failed → conflict', async () => {
    const g = await roomWithMaster(t.db);
    const out = await postMessageCommand(
      t.db,
      g.person.actor,
      g.roomId,
      body('r', [g.masterAgentId]),
    );
    const [rr] = out.body.replyRequests;
    expect(await codeOf(retryReplyRequestCommand(t.db, g.person.actor, rr?.id ?? '', key()))).toBe(
      'conflict',
    );
    await t.db
      .updateTable('reply_request')
      .set({ state: 'failed' })
      .where('id', '=', rr?.id ?? '')
      .execute();
    const retried = await retryReplyRequestCommand(t.db, g.person.actor, rr?.id ?? '', key());
    expect(retried.status).toBe(201);
    expect(retried.body.id).not.toBe(rr?.id);
    expect(retried.body).toMatchObject({ messageId: rr?.messageId, state: 'queued' });
  });

  it('retrying a request that was already retried → conflict, no new request', async () => {
    const g = await roomWithMaster(t.db);
    const out = await postMessageCommand(
      t.db,
      g.person.actor,
      g.roomId,
      body('r2', [g.masterAgentId]),
    );
    const [rr] = out.body.replyRequests;
    await t.db
      .updateTable('reply_request')
      .set({ state: 'failed' })
      .where('id', '=', rr?.id ?? '')
      .execute();
    await retryReplyRequestCommand(t.db, g.person.actor, rr?.id ?? '', key());
    const before = await counts(g.roomId);
    expect(await codeOf(retryReplyRequestCommand(t.db, g.person.actor, rr?.id ?? '', key()))).toBe(
      'conflict',
    );
    expect(await counts(g.roomId)).toEqual(before);
  });

  it('INV-23 a failure injected after the router leaves no message, request, run or job', async () => {
    const g = await roomWithMaster(t.db);
    const jobsBefore = await startJobs();
    await expect(
      withTx(t.db, async (tx) => {
        await postMessage(tx, g.person.actor, g.roomId, body('doomed', [g.masterAgentId]));
        throw new Error('injected');
      }),
    ).rejects.toThrow('injected');
    expect(await counts(g.roomId)).toEqual({ requests: 0, runs: 0 });
    const msgs = await t.db
      .selectFrom('message')
      .select('id')
      .where('room_id', '=', g.roomId)
      .execute();
    expect(msgs).toHaveLength(0);
    expect(await startJobs()).toBe(jobsBefore);
  });

  it('INV-09 an agent named in a room of another workspace member list is rejected', async () => {
    const g = await roomWithMaster(t.db);
    const h = await roomWithMaster(t.db);
    expect(
      await codeOf(
        postMessageCommand(t.db, g.person.actor, g.roomId, body('x', [h.masterAgentId])),
      ),
    ).toBe('validation_failed');
  });

  it('R1 Home: the first Home message creates the personal agent lazily, once', async () => {
    const g = await roomWithMaster(t.db);
    const home = g.person.homeRoomId;
    const a = await postMessageCommand(t.db, g.person.actor, home, body('hello'));
    const b = await postMessageCommand(t.db, g.person.actor, home, body('again'));
    const agentA = a.body.replyRequests[0]?.agent;
    expect(agentA?.actsFor?.id).toBe(g.person.principalId);
    expect(b.body.replyRequests[0]?.agent.id).toBe(agentA?.id);
    const def = await t.db
      .selectFrom('agent_definition')
      .select(['kind', 'version'])
      .where('principal_id', '=', agentA?.id ?? '')
      .execute();
    expect(def).toEqual([{ kind: 'personal', version: 1 }]);
  });
});
