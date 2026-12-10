import { withTx } from '@koinos/db';
import { createTestDb, type TestDb } from '@koinos/db/testing';
import { taskRoom, type TaskRoom } from '@koinos/testkit';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bridgeReply } from '../runs/bridge.js';
import { claimRun } from '../runs/claim.js';
import { DEFAULT_RUN_BUDGET_MICROUSD, setRunBudgetMicrousd } from '../runs/create.js';
import { authenticateRunToken } from '../runs/token.js';
import { markRunReady } from '../runs/ready.js';
import { startInternalAttempt } from './attempt-start.js';
import { endAttemptCompleted } from './attempt-end.js';
import { cancelTaskCommand, createTaskCommand } from './commands.js';
import { lockTask } from './guard.js';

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

async function create(over: Record<string, unknown> = {}) {
  const room = await t.db
    .selectFrom('room')
    .select('control_generation')
    .where('id', '=', r.roomId)
    .executeTakeFirstOrThrow();
  const out = await createTaskCommand(t.db, r.person.actor, r.roomId, {
    commandKey: key(),
    controlGeneration: room.control_generation,
    kind: 'work',
    title: 'Build',
    brief: 'Build the form',
    expectedResult: 'A form',
    completionRequires: ['work'],
    dependsOn: [],
    ...over,
  });
  return out.body;
}

const runOf = (taskId: string) =>
  t.db.selectFrom('run').selectAll().where('task_id', '=', taskId).orderBy('created_at').execute();
const taskRow = (id: string) =>
  t.db.selectFrom('task').selectAll().where('id', '=', id).executeTakeFirstOrThrow();

const report = (taskId: string, attemptNo: number, extra: Record<string, unknown> = {}) =>
  withTx(t.db, (tx) =>
    endAttemptCompleted(tx, {
      workspaceId: r.workspaceId,
      taskId,
      attemptNo,
      agentPrincipalId: r.devAgentId,
      report: { summary: 'Found 2 bugs', outcome: 'fail', ...extra },
    }),
  );

describe('attempt-run claim', () => {
  it('compiles the task frame, grants at most the task grant, and mints a token', async () => {
    const task = await create({ assigneeId: r.devAgentId });
    await t.db
      .updateTable('task')
      .set({ tool_grant: ['get', 'report'] })
      .where('id', '=', task.id)
      .execute();
    const [run] = await runOf(task.id);
    const claimed = await claimRun(t.db, run?.id ?? '');
    if (claimed.status !== 'claimed') throw new Error(claimed.status);
    expect(claimed.context).toContain('Task (work): Build');
    expect(claimed.context).toContain('A form');
    expect([...claimed.toolGrant].sort()).toEqual(['checkpoint', 'get', 'report', 'request_input']);
    const after = await t.db
      .selectFrom('run')
      .select(['state', 'control_generation', 'token_hash'])
      .where('id', '=', run?.id ?? '')
      .executeTakeFirstOrThrow();
    expect(after.state).toBe('starting');
    expect(after.control_generation).toBe(0);
    expect(after.token_hash).not.toBeNull();
    const manifest = await t.db
      .selectFrom('manifest')
      .select('sources')
      .where('run_id', '=', run?.id ?? '')
      .executeTakeFirstOrThrow();
    expect(JSON.stringify(manifest.sources)).toContain('"kind":"task"');
  });

  it('a run whose attempt is no longer current fails superseded and mints no token', async () => {
    const task = await create({ assigneeId: r.devAgentId });
    await cancelTaskCommand(t.db, r.person.actor, task.id, { commandKey: key() });
    const [run] = await runOf(task.id);
    expect((await claimRun(t.db, run?.id ?? '')).status).toBe('superseded');
    const after = await t.db
      .selectFrom('run')
      .select(['state', 'error', 'token_hash'])
      .where('id', '=', run?.id ?? '')
      .executeTakeFirstOrThrow();
    expect(after).toMatchObject({ state: 'failed', error: 'superseded', token_hash: null });
  });
});

describe('run budget', () => {
  it('an attempt run gets the configured budget, not the default', async () => {
    setRunBudgetMicrousd(123_456);
    try {
      const task = await create({ assigneeId: r.devAgentId });
      const [run] = await runOf(task.id);
      expect(run?.budget_microusd).toBe('123456');
    } finally {
      setRunBudgetMicrousd(DEFAULT_RUN_BUDGET_MICROUSD);
    }
  });
});

describe('INV-22 attempt runs compare the task generation', () => {
  async function claimed() {
    const task = await create({ assigneeId: r.devAgentId });
    const [run] = await runOf(task.id);
    const c = await claimRun(t.db, run?.id ?? '');
    if (c.status !== 'claimed') throw new Error(c.status);
    const auth = await authenticateRunToken(t.db, c.token);
    if (!auth) throw new Error('auth');
    return { task, auth };
  }
  it('a room bump does not stale an attempt run, a task bump does', async () => {
    const { task, auth } = await claimed();
    await t.db
      .updateTable('room')
      .set({ control_generation: 5 })
      .where('id', '=', r.roomId)
      .execute();
    await expect(bridgeReply(t.db, auth, { body: 'ok' }, 1)).resolves.toBeDefined();
    await t.db
      .updateTable('task')
      .set({ control_generation: 1 })
      .where('id', '=', task.id)
      .execute();
    await expect(bridgeReply(t.db, auth, { body: 'again' }, 2)).rejects.toMatchObject({
      code: 'stale_generation',
    });
  });
});

describe('INV-18 attempts are fenced', () => {
  it('only one live attempt per task', async () => {
    const task = await create({ assigneeId: r.devAgentId });
    await expect(
      withTx(t.db, async (tx) =>
        startInternalAttempt(tx, await lockTask(tx, r.workspaceId, task.id), r.person.principalId),
      ),
    ).rejects.toThrow();
    expect((await taskRow(task.id)).current_attempt_no).toBe(1);
  });

  it('only the current attempt closes the task; the report goes to the output room and a replay is fenced', async () => {
    const task = await create({ assigneeId: r.devAgentId });
    const [run] = await runOf(task.id);
    await claimRun(t.db, run?.id ?? '');
    await markRunReady(t.db, run?.id ?? '');
    expect(
      (
        await t.db
          .selectFrom('attempt')
          .select('state')
          .where('task_id', '=', task.id)
          .executeTakeFirstOrThrow()
      ).state,
    ).toBe('running');
    await expect(report(task.id, 2)).rejects.toMatchObject({ code: 'fenced' });
    expect((await taskRow(task.id)).status).toBe('active');
    const done = await report(task.id, 1);
    expect(done.status).toBe('done');
    expect(done.outcome).toBe('fail');
    const attempt = await t.db
      .selectFrom('attempt')
      .select(['state', 'outcome'])
      .where('task_id', '=', task.id)
      .executeTakeFirstOrThrow();
    expect(attempt).toEqual({ state: 'ended', outcome: 'completed' });
    const ev = await t.db
      .selectFrom('event')
      .select(['room_id', 'payload'])
      .where('subject_id', '=', task.id)
      .where('kind', '=', 'task.reported')
      .executeTakeFirstOrThrow();
    expect(ev.room_id).toBe(r.roomId);
    expect(ev.payload).toMatchObject({ summary: 'Found 2 bugs', outcome: 'fail' });
    await expect(report(task.id, 1)).rejects.toMatchObject({ code: 'fenced' });
  });

  it('a task with a reviewer goes to review, not done', async () => {
    const task = await create({ assigneeId: r.devAgentId, reviewerId: r.reviewer.principalId });
    const done = await report(task.id, 1);
    expect(done.status).toBe('review');
    const note = await t.db
      .selectFrom('notification')
      .select('priority')
      .where('principal_id', '=', r.reviewer.principalId)
      .where('kind', '=', 'task.reported')
      .where('subject_id', '=', task.id)
      .executeTakeFirstOrThrow();
    expect(note.priority).toBe(2);
  });
});

describe('waiting on a dependency (DoD 4)', () => {
  it('accepting with an open dependency waits; the dependency done wakes it with an attempt and run', async () => {
    const a = await create({ assigneeId: r.devAgentId });
    const b = await create({ assigneeId: r.devAgentId, dependsOn: [a.id] });
    expect(b.status).toBe('waiting');
    expect(b.waiting).toMatchObject({ kind: 'dependency' });
    expect(await runOf(b.id)).toHaveLength(0);
    expect((await taskRow(b.id)).current_attempt_no).toBe(0);
    await report(a.id, 1);
    const woke = await taskRow(b.id);
    expect(woke).toMatchObject({ status: 'active', waiting_kind: null, current_attempt_no: 1 });
    expect(await runOf(b.id)).toHaveLength(1);
  });

  it('a cancelled dependency leaves the waiter waiting and sends one P1 to its owner', async () => {
    const a = await create();
    const b = await create({ assigneeId: r.devAgentId, dependsOn: [a.id] });
    await cancelTaskCommand(t.db, r.person.actor, a.id, { commandKey: key() });
    expect((await taskRow(b.id)).status).toBe('waiting');
    const notes = await t.db
      .selectFrom('notification')
      .select('id')
      .where('subject_id', '=', b.id)
      .where('kind', '=', 'task.dependency_cancelled')
      .where('priority', '=', 1)
      .execute();
    expect(notes).toHaveLength(1);
  });

  it('a dependency in another room is validation_failed', async () => {
    await expect(create({ dependsOn: [crypto.randomUUID()] })).rejects.toMatchObject({
      code: 'validation_failed',
    });
  });
});
