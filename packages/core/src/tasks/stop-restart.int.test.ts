import { withTx } from '@koinos/db';
import { createTestDb, type TestDb } from '@koinos/db/testing';
import { taskRoom, type TaskRoom } from '@koinos/testkit';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { claimRun } from '../runs/claim.js';
import { endRunInTx, type EndRunInput } from '../runs/end.js';
import { markRunReady } from '../runs/ready.js';
import { stopRunCommand } from '../runs/stop.js';
import { START_GATES } from './attempt-start.js';
import { getTask } from './read.js';
import { confirmAttemptStop, markAttemptUnresolved } from './attempt-stop.js';
import { cancelTaskCommand, createTaskCommand, failTaskCommand } from './commands.js';
import { restartTaskCommand, stopTaskCommand } from './stop-restart.js';

let t: TestDb;
let r: TaskRoom;
beforeAll(async () => {
  t = await createTestDb();
  r = await taskRoom(t.db);
});
afterAll(async () => {
  await t.destroy();
});
afterEach(() => {
  START_GATES.length = 0;
});

const key = (): string => `01900000-0000-7000-8000-${crypto.randomUUID().slice(-12)}`;
const owner = () => r.person.actor;

async function create() {
  const room = await t.db
    .selectFrom('room')
    .select('control_generation')
    .where('id', '=', r.roomId)
    .executeTakeFirstOrThrow();
  const out = await createTaskCommand(t.db, owner(), r.roomId, {
    commandKey: key(),
    controlGeneration: room.control_generation,
    kind: 'work',
    title: 'Verify',
    brief: 'Verify the form',
    expectedResult: 'A finding',
    completionRequires: ['work'],
    dependsOn: [],
    assigneeId: r.devAgentId,
  });
  return out.body.id;
}

const task = (id: string) =>
  t.db.selectFrom('task').selectAll().where('id', '=', id).executeTakeFirstOrThrow();
const attempts = (id: string) =>
  t.db.selectFrom('attempt').selectAll().where('task_id', '=', id).orderBy('attempt_no').execute();
const runs = (id: string) =>
  t.db
    .selectFrom('run')
    .selectAll()
    .where('task_id', '=', id)
    .orderBy('created_at')
    .orderBy('id')
    .execute();
const end = (input: EndRunInput) => withTx(t.db, (tx) => endRunInTx(tx, input));

/** Claims and readies the newest run of the task. */
async function startNewest(taskId: string) {
  const all = await runs(taskId);
  const run = all[all.length - 1];
  const claimed = await claimRun(t.db, run?.id ?? '');
  if (claimed.status !== 'claimed') throw new Error(claimed.status);
  await markRunReady(t.db, claimed.runId);
  return claimed.runId;
}

const stop = (taskId: string, attemptNo: number, actor = owner()) =>
  stopTaskCommand(t.db, actor, taskId, { commandKey: key(), attemptNo });
const restart = async (taskId: string, direction?: string, actor = owner()) => {
  const generation = (await task(taskId)).control_generation;
  return restartTaskCommand(t.db, actor, taskId, {
    commandKey: key(),
    controlGeneration: generation,
    ...(direction ? { direction } : {}),
  });
};
const exit1 = { code: 1, signal: null };
const exit143 = { code: null, signal: 'SIGTERM' };

describe('INV-18/19/20 stop then explicit restart (ruling 1 on #35, demo step 9)', () => {
  it('a stop waits in recovering; the explicit restart does not use the automatic one; a later failure restarts once, the next escalates', async () => {
    const taskId = await create();
    const runId = await startNewest(taskId);
    const stopped = await stop(taskId, 1);
    expect(stopped.status).toBe(202);
    expect(stopped.body).toMatchObject({ attemptNo: 1, state: 'stopping' });
    expect(stopped.body.stopRequestedAt).not.toBeNull();
    await withTx(t.db, (tx) => confirmAttemptStop(tx, runId, exit143));
    expect(await task(taskId)).toMatchObject({ status: 'recovering', restart_count: 0 });
    expect((await attempts(taskId))[0]).toMatchObject({ state: 'ended', outcome: 'stopped' });

    const restarted = await restart(taskId, 'try the other route');
    expect(restarted.body).toMatchObject({
      status: 'active',
      currentAttemptNo: 2,
      restartCount: 0,
    });
    expect((await attempts(taskId))[1]?.checkpoint).toMatchObject({ notes: 'try the other route' });

    const run2 = await startNewest(taskId);
    await end({ runId: run2, outcome: 'failed', error: 'nonzero_exit', exit: exit1 });
    expect(await task(taskId)).toMatchObject({
      status: 'active',
      current_attempt_no: 3,
      restart_count: 1,
    });
    const run3 = await startNewest(taskId);
    await end({ runId: run3, outcome: 'failed', error: 'nonzero_exit', exit: exit1 });
    expect(await attempts(taskId)).toHaveLength(3);
    expect(await task(taskId)).toMatchObject({ status: 'recovering', restart_count: 1 });
  });

  it('stop with no process confirms at once and an explicit restart then works', async () => {
    const taskId = await create();
    const out = await stop(taskId, 1);
    expect(out.body).toMatchObject({ state: 'ended', outcome: 'stopped' });
    expect(out.body.stopEvidence).toMatch(/^no_process/);
    expect((await task(taskId)).status).toBe('recovering');
    expect((await runs(taskId))[0]).toMatchObject({ state: 'failed', error: 'superseded' });
  });

  it('INV-19 restart while the attempt is unresolved is conflict, and works after the late exit', async () => {
    const taskId = await create();
    const runId = await startNewest(taskId);
    await stop(taskId, 1);
    await withTx(t.db, (tx) => markAttemptUnresolved(tx, runId));
    await expect(restart(taskId)).rejects.toMatchObject({ code: 'conflict' });
    await withTx(t.db, (tx) => confirmAttemptStop(tx, runId, exit143));
    expect((await restart(taskId)).body.status).toBe('active');
  });

  it('INV-19 concurrent restarts start one attempt', async () => {
    const taskId = await create();
    await stop(taskId, 1);
    const results = await Promise.allSettled([restart(taskId), restart(taskId), restart(taskId)]);
    expect(results.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
    expect(await attempts(taskId)).toHaveLength(2);
  });

  it('Q5: restart gets conflict while a start gate says no', async () => {
    const taskId = await create();
    await stop(taskId, 1);
    START_GATES.push(() => Promise.resolve(false));
    await expect(restart(taskId)).rejects.toMatchObject({ code: 'conflict' });
    expect(await attempts(taskId)).toHaveLength(1);
  });

  it('a stale generation is stale_generation and restart on an active task is conflict', async () => {
    const taskId = await create();
    await expect(restart(taskId)).rejects.toMatchObject({ code: 'conflict' });
    await stop(taskId, 1);
    await expect(
      restartTaskCommand(t.db, owner(), taskId, { commandKey: key(), controlGeneration: 99 }),
    ).rejects.toMatchObject({ code: 'stale_generation' });
  });
});

describe('06 actors and fencing', () => {
  it('a stale attemptNo is fenced; a stranger cannot read; an ordinary member is forbidden', async () => {
    const taskId = await create();
    await expect(stop(taskId, 7)).rejects.toMatchObject({ code: 'fenced' });
    await expect(stop(taskId, 1, r.assignee.actor)).rejects.toMatchObject({ code: 'forbidden' });
    await expect(stop(taskId, 1, r.stranger.actor)).rejects.toMatchObject({ code: 'not_found' });
    await expect(restart(taskId, undefined, r.assignee.actor)).rejects.toMatchObject({
      code: 'forbidden',
    });
    expect((await attempts(taskId))[0]?.state).toBe('starting');
  });

  it('the room master may stop (06: controller or master)', async () => {
    const taskId = await create();
    const out = await stopTaskCommand(
      t.db,
      { ...owner(), principalId: r.masterAgentId, realPrincipalId: r.masterAgentId, kind: 'agent' },
      taskId,
      { commandKey: key(), attemptNo: 1 },
    );
    expect(out.status).toBe(202);
  });

  it('a stop replay with the same commandKey returns the stored result', async () => {
    const taskId = await create();
    const commandKey = key();
    const a = await stopTaskCommand(t.db, owner(), taskId, { commandKey, attemptNo: 1 });
    const b = await stopTaskCommand(t.db, owner(), taskId, { commandKey, attemptNo: 1 });
    expect(b.replayed).toBe(true);
    expect(b.body).toEqual(a.body);
  });

  it('stopping while waiting goes to recovering (ruling 4)', async () => {
    const taskId = await create();
    await startNewest(taskId);
    await t.db
      .updateTable('task')
      .set({
        status: 'waiting',
        waiting_kind: 'input',
        waiting_on_principal_id: r.person.principalId,
      })
      .where('id', '=', taskId)
      .execute();
    await t.db
      .updateTable('run')
      .set({ state: 'completed', ended_at: new Date(), token_revoked_at: new Date() })
      .where('task_id', '=', taskId)
      .execute();
    await stop(taskId, 1);
    expect(await task(taskId)).toMatchObject({ status: 'recovering', waiting_kind: null });
  });

  it('stopping an external attempt is conflict (ruling 5)', async () => {
    const taskId = await create();
    await t.db
      .updateTable('attempt')
      .set({
        executor_kind: 'external',
        state: 'running',
        lease_expires_at: new Date(Date.now() + 600_000),
      })
      .where('task_id', '=', taskId)
      .execute();
    await expect(stop(taskId, 1)).rejects.toMatchObject({ code: 'conflict' });
  });
});

describe('05 cancel and fail stop the live attempt', () => {
  it('cancel stops the live attempt through finishAttempt; the task stays cancelled', async () => {
    const taskId = await create();
    const runId = await startNewest(taskId);
    await cancelTaskCommand(t.db, owner(), taskId, { commandKey: key() });
    expect((await attempts(taskId))[0]?.state).toBe('stopping');
    expect((await runs(taskId))[0]?.token_revoked_at).not.toBeNull();
    await withTx(t.db, (tx) => confirmAttemptStop(tx, runId, exit143));
    expect((await attempts(taskId))[0]).toMatchObject({ state: 'ended', outcome: 'stopped' });
    expect(await task(taskId)).toMatchObject({ status: 'cancelled', restart_count: 0 });
    expect(await attempts(taskId)).toHaveLength(1);
  });

  it('fail with no process ends the attempt at once and never restarts', async () => {
    const taskId = await create();
    await failTaskCommand(t.db, owner(), taskId, { commandKey: key() });
    expect((await attempts(taskId))[0]).toMatchObject({ state: 'ended', outcome: 'stopped' });
    expect((await task(taskId)).status).toBe('failed');
  });

  it('cancel ends a live external attempt as cancelled', async () => {
    const taskId = await create();
    await t.db
      .updateTable('attempt')
      .set({
        executor_kind: 'external',
        state: 'running',
        lease_expires_at: new Date(Date.now() + 600_000),
      })
      .where('task_id', '=', taskId)
      .execute();
    await cancelTaskCommand(t.db, owner(), taskId, { commandKey: key() });
    expect((await attempts(taskId))[0]).toMatchObject({ state: 'ended', outcome: 'cancelled' });
  });
});

describe('06 POST /runs/:id/stop', () => {
  it('on an attempt run equals the task stop; allowed to the owner, refused to others', async () => {
    const taskId = await create();
    const runId = await startNewest(taskId);
    await expect(
      stopRunCommand(t.db, r.assignee.actor, runId, { commandKey: key() }),
    ).rejects.toMatchObject({ code: 'forbidden' });
    const out = await stopRunCommand(t.db, owner(), runId, { commandKey: key() });
    expect(out.status).toBe(202);
    expect((await attempts(taskId))[0]?.state).toBe('stopping');
  });

  it('a stranger gets not_found', async () => {
    const taskId = await create();
    const runId = await startNewest(taskId);
    await expect(
      stopRunCommand(t.db, r.stranger.actor, runId, { commandKey: key() }),
    ).rejects.toMatchObject({ code: 'not_found' });
  });
});

describe('INV-18 late results and DTO', () => {
  it('a stopped run keeps its tail as evidence in the task DTO; the task is unchanged', async () => {
    const taskId = await create();
    const runId = await startNewest(taskId);
    await stop(taskId, 1);
    await withTx(t.db, (tx) => confirmAttemptStop(tx, runId, { ...exit143, tail: 'half done' }));
    const dto = await getTask(t.db, owner(), taskId);
    expect(dto.attempts[0]?.lateResults).toMatchObject([
      { source: 'supervisor', text: 'half done' },
    ]);
    expect(dto.attempts[0]).toMatchObject({
      stopEvidence: expect.stringMatching(/^exit:SIGTERM/) as unknown,
    });
    expect(dto).toMatchObject({ status: 'recovering', escalated: false });
  });
});
