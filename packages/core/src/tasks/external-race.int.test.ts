import { withTx } from '@koinos/db';
import { createTestDb, type TestDb } from '@koinos/db/testing';
import { personWithPat, taskRoom, type TaskRoom } from '@koinos/testkit';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { authenticatePat, type PatAuth } from '../pat/token.js';
import { createTaskCommand } from './commands.js';
import { claimTask, expireLease, renewLease } from './external.js';

let t: TestDb;
let r: TaskRoom;
beforeAll(async () => {
  t = await createTestDb();
  r = await taskRoom(t.db);
});
afterAll(async () => {
  await t.destroy();
});

const key = (): string => `01900000-0000-7000-8000-${crypto.randomUUID().slice(-12)}`;
const T0 = new Date('2026-06-01T10:00:00.000Z');
const LEASE_END = new Date(T0.getTime() + 10 * 60_000);

async function patFor(): Promise<PatAuth> {
  const p = await personWithPat(t.db, { person: r.person });
  const auth = await authenticatePat(t.db, p.token, new Date());
  if (!auth) throw new Error('pat did not authenticate');
  return auth;
}

async function newTask(): Promise<string> {
  const room = await t.db
    .selectFrom('room')
    .select('control_generation')
    .where('id', '=', r.roomId)
    .executeTakeFirstOrThrow();
  const out = await createTaskCommand(t.db, r.person.actor, r.roomId, {
    commandKey: key(),
    controlGeneration: room.control_generation,
    kind: 'work',
    title: 'Race',
    brief: 'b',
    expectedResult: 'e',
    completionRequires: ['work'],
    dependsOn: [],
  });
  return out.body.id;
}

/** Waits until `n` backends of this database wait on a lock. */
async function waitBlocked(n: number, timeoutMs = 8000): Promise<void> {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    const res = await sql<{ n: string }>`
      SELECT count(*)::text AS n FROM pg_stat_activity
      WHERE datname = current_database() AND wait_event_type = 'Lock'`.execute(t.db);
    if (Number(res.rows[0]?.n ?? 0) >= n) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(`fewer than ${n} backends are blocked on a lock`);
}

const settle = <T>(p: Promise<T>): Promise<{ ok: true; value: T } | { ok: false; code: string }> =>
  p.then(
    (value) => ({ ok: true as const, value }),
    (e: { code?: string; message?: string }) => ({ ok: false as const, code: e.code ?? 'error' }),
  );

/**
 * Transaction A takes the task lock (its first lock), both contenders start and are proven blocked
 * behind it, then A takes the room lock (its next lock, the one `appendEvent` takes) and commits.
 * A reversed order anywhere in the contenders would deadlock here.
 */
async function holdTaskThenRoom(
  taskId: string,
  start: () => Promise<unknown>[],
): Promise<unknown[]> {
  let running: Promise<unknown>[] = [];
  await withTx(t.db, async (tx) => {
    await tx.selectFrom('task').select('id').where('id', '=', taskId).forUpdate().execute();
    running = start();
    await waitBlocked(running.length);
    await tx.selectFrom('room').select('id').where('id', '=', r.roomId).forUpdate().execute();
  });
  return Promise.all(running);
}

describe('INV-21 claim vs expiry (deadlock-capable)', () => {
  it('20 rounds: never two live attempts, never a deadlock, one of two valid end states', async () => {
    const second = await patFor();
    for (let i = 0; i < 20; i++) {
      const first = await patFor();
      const taskId = await newTask();
      await claimTask(t.db, first, { command_key: key(), task_id: taskId }, T0);
      const [expiry, claim] = (await holdTaskThenRoom(taskId, () => [
        settle(expireLease(t.db, { taskId, attemptNo: 1 }, LEASE_END)),
        settle(claimTask(t.db, second, { command_key: key(), task_id: taskId }, LEASE_END)),
      ])) as [Awaited<ReturnType<typeof settle>>, Awaited<ReturnType<typeof settle>>];
      for (const x of [expiry, claim]) {
        if (!x.ok) expect(['conflict']).toContain(x.code);
      }
      const attempts = await t.db
        .selectFrom('attempt')
        .selectAll()
        .where('task_id', '=', taskId)
        .orderBy('attempt_no')
        .execute();
      expect(attempts.filter((a) => a.state !== 'ended').length).toBeLessThanOrEqual(1);
      expect(attempts[0]?.outcome).toBe('fenced');
      const task = await t.db
        .selectFrom('task')
        .select(['status', 'assignee_principal_id'])
        .where('id', '=', taskId)
        .executeTakeFirstOrThrow();
      if (claim.ok) {
        expect(attempts).toHaveLength(2);
        expect(attempts[1]?.state).toBe('running');
        expect(task.assignee_principal_id).toBe(second.agent.principalId);
        const job = await t.db
          .selectFrom('job')
          .select('id')
          .where('dedupe_key', '=', `lease:${taskId}:2`)
          .executeTakeFirst();
        expect(job).toBeDefined();
      } else {
        expect(attempts).toHaveLength(1);
        expect(task).toEqual({ status: 'unassigned', assignee_principal_id: null });
      }
    }
  }, 120_000);
});

describe('INV-21 renew vs expiry (deadlock-capable)', () => {
  it('20 rounds: renewed and running, or fenced with the renew fenced, never both', async () => {
    for (let i = 0; i < 20; i++) {
      const auth = await patFor();
      const taskId = await newTask();
      await claimTask(t.db, auth, { command_key: key(), task_id: taskId }, T0);
      const justBefore = new Date(LEASE_END.getTime() - 1);
      const [renew, expiry] = (await holdTaskThenRoom(taskId, () => [
        settle(
          renewLease(
            t.db,
            auth,
            { command_key: key(), task_id: taskId, attempt_no: 1 },
            justBefore,
          ),
        ),
        settle(expireLease(t.db, { taskId, attemptNo: 1 }, LEASE_END)),
      ])) as [Awaited<ReturnType<typeof settle>>, Awaited<ReturnType<typeof settle>>];
      const a = await t.db
        .selectFrom('attempt')
        .select(['state', 'outcome', 'lease_expires_at'])
        .where('task_id', '=', taskId)
        .where('attempt_no', '=', 1)
        .executeTakeFirstOrThrow();
      if (renew.ok) {
        expect(a.state).toBe('running');
        expect(a.lease_expires_at?.getTime()).toBe(justBefore.getTime() + 10 * 60_000);
        expect(expiry.ok && expiry.value).toBe('rearmed');
        const job = await t.db
          .selectFrom('job')
          .select('run_at')
          .where('dedupe_key', '=', `lease:${taskId}:1`)
          .executeTakeFirstOrThrow();
        expect(job.run_at.getTime()).toBe(a.lease_expires_at?.getTime());
      } else {
        expect(renew).toEqual({ ok: false, code: 'fenced' });
        expect([a.state, a.outcome]).toEqual(['ended', 'fenced']);
      }
    }
  }, 120_000);
});

describe('INV-21 harness reversal check', () => {
  it('a transaction that takes the room before the task deadlocks with a claim (40P01), so the rounds above can detect it', async () => {
    const auth = await patFor();
    const taskId = await newTask();
    let claim: ReturnType<typeof settle> | undefined;
    const reversed = await settle(
      withTx(t.db, async (tx) => {
        await tx.selectFrom('room').select('id').where('id', '=', r.roomId).forUpdate().execute();
        claim = settle(claimTask(t.db, auth, { command_key: key(), task_id: taskId }, T0));
        await waitBlocked(1);
        await tx.selectFrom('task').select('id').where('id', '=', taskId).forUpdate().execute();
      }),
    );
    const claimed = await claim;
    const codes = [reversed, claimed].map((x) => (x && !x.ok ? x.code : 'ok'));
    expect(codes).toContain('40P01');
  }, 30_000);
});
