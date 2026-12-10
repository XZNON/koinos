import { withTx } from '@koinos/db';
import { createTestDb, type TestDb } from '@koinos/db/testing';
import { taskRoom, type TaskRoom } from '@koinos/testkit';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { requestAttemptStop } from '../tasks/attempt-stop.js';
import { cancelQueuedRuns } from './end.js';

let t: TestDb;
beforeAll(async () => {
  t = await createTestDb();
});
afterAll(async () => {
  await t.destroy();
});

async function waitBlocked(count: number, timeoutMs = 8000): Promise<void> {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    const res = await sql<{ n: string }>`
      SELECT count(*)::text AS n FROM pg_stat_activity
      WHERE datname = current_database() AND wait_event_type = 'Lock'`.execute(t.db);
    if (Number(res.rows[0]?.n ?? 0) >= count) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(`fewer than ${count} backends are blocked on a lock`);
}

type Settled = { ok: true } | { ok: false; code: string };
const settle = (p: Promise<unknown>): Promise<Settled> =>
  p.then(
    () => ({ ok: true as const }),
    (e: { code?: string }) => ({ ok: false as const, code: e.code ?? 'error' }),
  );

async function newRoom(r: TaskRoom): Promise<string> {
  const base = await t.db
    .selectFrom('room')
    .select('house_id')
    .where('id', '=', r.roomId)
    .executeTakeFirstOrThrow();
  return (
    await t.db
      .insertInto('room')
      .values({
        workspace_id: r.workspaceId,
        house_id: base.house_id,
        kind: 'room',
        name: `Room ${crypto.randomUUID().slice(0, 6)}`,
        lead_principal_id: r.person.principalId,
      })
      .returning('id')
      .executeTakeFirstOrThrow()
  ).id;
}

/** A finished task in `roomId` with a queued run of its first (ended) attempt. */
async function queuedRun(
  r: TaskRoom,
  roomId: string,
  live = false,
): Promise<{ taskId: string; runId: string }> {
  const def = await t.db
    .selectFrom('agent_definition')
    .select('id')
    .where('principal_id', '=', r.masterAgentId)
    .executeTakeFirstOrThrow();
  const task = await t.db
    .insertInto('task')
    .values({
      workspace_id: r.workspaceId,
      room_id: roomId,
      requested_in_room_id: roomId,
      output_room_id: roomId,
      kind: 'work',
      title: 'T',
      brief: 'b',
      expected_result: 'e',
      created_by: r.person.principalId,
      owner_principal_id: r.person.principalId,
      status: live ? 'active' : 'done',
      current_attempt_no: 1,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  await t.db
    .insertInto('attempt')
    .values({
      task_id: task.id,
      attempt_no: 1,
      workspace_id: r.workspaceId,
      executor_principal_id: r.masterAgentId,
      executor_kind: 'internal',
      state: live ? 'starting' : 'ended',
      outcome: live ? null : 'completed',
    })
    .execute();
  const run = await t.db
    .insertInto('run')
    .values({
      workspace_id: r.workspaceId,
      room_id: roomId,
      agent_principal_id: r.masterAgentId,
      agent_definition_id: def.id,
      task_id: task.id,
      attempt_no: 1,
      acting_for_principal_id: r.person.principalId,
      audience_room_id: roomId,
      budget_microusd: '1000',
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  return { taskId: task.id, runId: run.id };
}

const lockRow = (
  tx: Parameters<Parameters<typeof withTx>[1]>[0],
  table: 'run' | 'task' | 'room',
  id: string,
) => tx.selectFrom(table).select('id').where('id', '=', id).forUpdate().execute();

async function expectAllEnded(runIds: string[]): Promise<void> {
  const rows = await t.db.selectFrom('run').select('state').where('id', 'in', runIds).execute();
  expect(rows.map((x) => x.state)).toEqual(runIds.map(() => 'failed'));
}

describe('04 Lock order: cancelQueuedRuns (deadlock-capable)', () => {
  it('against a task command that holds the later task, then locks the room', async () => {
    const r = await taskRoom(t.db);
    // Two queued runs in one room, tasks `ta` < `tb`. A holds `tb`, then wants the room.
    const a = await queuedRun(r, r.roomId);
    const b = await queuedRun(r, r.roomId);
    let cancel: Promise<Settled> | undefined;
    const other = await settle(
      withTx(t.db, async (tx) => {
        await lockRow(tx, 'task', b.taskId);
        cancel = settle(
          withTx(t.db, (c) => cancelQueuedRuns(c, r.workspaceId, 'installation_revoked')),
        );
        await waitBlocked(1);
        await lockRow(tx, 'room', r.roomId);
      }),
    );
    expect(await cancel).toEqual({ ok: true });
    expect(other).toEqual({ ok: true });
    await expectAllEnded([a.runId, b.runId]);
  });

  it('against a path that locks two rooms in sorted order', async () => {
    const r = await taskRoom(t.db);
    const [lo, hi] = [await newRoom(r), await newRoom(r)].sort() as [string, string];
    // The first run (ended first) is in `hi`, the second in `lo`.
    const a = await queuedRun(r, hi);
    const b = await queuedRun(r, lo);
    let cancel: Promise<Settled> | undefined;
    const other = await settle(
      withTx(t.db, async (tx) => {
        await lockRow(tx, 'room', lo);
        cancel = settle(
          withTx(t.db, (c) => cancelQueuedRuns(c, r.workspaceId, 'installation_revoked')),
        );
        await waitBlocked(1);
        await lockRow(tx, 'room', hi);
      }),
    );
    expect(await cancel).toEqual({ ok: true });
    expect(other).toEqual({ ok: true });
    await expectAllEnded([a.runId, b.runId]);
  });

  it('claim (run, then task) against cancelQueuedRuns', async () => {
    const r = await taskRoom(t.db);
    const a = await queuedRun(r, r.roomId);
    let cancel: Promise<Settled> | undefined;
    const claim = await settle(
      withTx(t.db, async (tx) => {
        // A claim locks the run first, then (an attempt run) its task.
        await lockRow(tx, 'run', a.runId);
        cancel = settle(
          withTx(t.db, (c) => cancelQueuedRuns(c, r.workspaceId, 'installation_revoked')),
        );
        await waitBlocked(1);
        await lockRow(tx, 'task', a.taskId);
      }),
    );
    expect(await cancel).toEqual({ ok: true });
    expect(claim).toEqual({ ok: true });
  });

  it('claim (run, then task) against a task stop with a queued run', async () => {
    const r = await taskRoom(t.db);
    const a = await queuedRun(r, r.roomId, true);
    const who = { principalId: r.person.principalId, realPrincipalId: r.person.principalId };
    let stop: Promise<Settled> | undefined;
    const claim = await settle(
      withTx(t.db, async (tx) => {
        await lockRow(tx, 'run', a.runId);
        stop = settle(withTx(t.db, (s) => requestAttemptStop(s, r.workspaceId, a.taskId, 1, who)));
        // The stop either queues behind the claim (a bug: it then deadlocks) or finishes alone.
        await Promise.race([waitBlocked(1), stop]);
        await lockRow(tx, 'task', a.taskId);
      }),
    );
    expect(await stop).toEqual({ ok: true });
    expect(claim).toEqual({ ok: true });
    const attempt = await t.db
      .selectFrom('attempt')
      .select('state')
      .where('task_id', '=', a.taskId)
      .executeTakeFirstOrThrow();
    expect(attempt.state).toBe('ended');
  });
});
