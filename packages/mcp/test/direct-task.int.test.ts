import { claimRun, createTaskCommand, endRun, postMessageCommand } from '@koinos/core';
import { taskRoom, type TaskRoom } from '@koinos/testkit';
import { createTestDb, startWebApp, type TestDb, type WebApp } from '@koinos/testkit/web-app';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { callTool } from './helpers.js';

let t: TestDb;
let web: WebApp;
let r: TaskRoom;
beforeAll(async () => {
  t = await createTestDb();
  web = await startWebApp(t);
  r = await taskRoom(t.db);
});
afterAll(async () => {
  await web.close();
  await t.destroy();
});

const key = (): string => `01900000-0000-7000-8000-${crypto.randomUUID().slice(-12)}`;

async function createTask() {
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
    assigneeId: r.devAgentId,
  });
  return out.body;
}

async function attemptToken(taskId: string): Promise<{ token: string; runId: string }> {
  const run = await t.db
    .selectFrom('run')
    .select('id')
    .where('task_id', '=', taskId)
    .orderBy('created_at', 'desc')
    .executeTakeFirstOrThrow();
  const claimed = await claimRun(t.db, run.id);
  if (claimed.status !== 'claimed') throw new Error(claimed.status);
  return { token: claimed.token, runId: run.id };
}

async function masterToken(): Promise<string> {
  await t.db
    .updateTable('run')
    .set({ state: 'completed', token_revoked_at: new Date(), ended_at: new Date() })
    .where('agent_principal_id', '=', r.masterAgentId)
    .where('state', 'in', ['queued', 'starting', 'running'])
    .execute();
  await t.db
    .updateTable('reply_request')
    .set({ state: 'answered' })
    .where('agent_principal_id', '=', r.masterAgentId)
    .where('state', 'in', ['queued', 'running'])
    .execute();
  const out = await postMessageCommand(t.db, r.person.actor, r.roomId, {
    commandKey: key(),
    body: 'direct the build',
    addressedIds: [r.masterAgentId],
  });
  const run = await t.db
    .selectFrom('run')
    .select('id')
    .where('reply_request_id', '=', out.body.replyRequests[0]?.id ?? '')
    .executeTakeFirstOrThrow();
  const claimed = await claimRun(t.db, run.id);
  if (claimed.status !== 'claimed') throw new Error(claimed.status);
  return claimed.token;
}

const row = (id: string) =>
  t.db.selectFrom('task').selectAll().where('id', '=', id).executeTakeFirstOrThrow();
const attempts = (id: string) =>
  t.db.selectFrom('attempt').selectAll().where('task_id', '=', id).orderBy('attempt_no').execute();
const errorOf = (out: Awaited<ReturnType<typeof callTool>>) =>
  out.body.result?.structuredContent?.error?.code;

describe('direct_task (07, D18)', () => {
  it('the master stops the current attempt, then restarts it with a direction, as the master', async () => {
    const task = await createTask();
    const token = await masterToken();
    const stopped = await callTool(web.url, token, 'direct_task', {
      task_id: task.id,
      action: 'stop',
      attempt_no: 1,
    });
    expect(stopped.body.result?.isError).toBeUndefined();
    // No process was started for the queued run, so the stop confirms at once.
    expect((await attempts(task.id))[0]).toMatchObject({ state: 'ended', outcome: 'stopped' });
    expect((await row(task.id)).status).toBe('recovering');
    const stopEvent = await t.db
      .selectFrom('event')
      .select('actor_principal_id')
      .where('subject_id', '=', task.id)
      .where('kind', '=', 'attempt.stopping')
      .executeTakeFirstOrThrow();
    expect(stopEvent.actor_principal_id).toBe(r.masterAgentId);

    const restarted = await callTool(
      web.url,
      token,
      'direct_task',
      { task_id: task.id, action: 'restart', direction: 'use the new API' },
      2,
    );
    expect(restarted.body.result?.structuredContent).toMatchObject({
      task_status: 'active',
      attempt_no: 2,
      attempt_state: 'starting',
    });
    expect((await attempts(task.id))[1]?.checkpoint).toMatchObject({ notes: 'use the new API' });
    expect(await row(task.id)).toMatchObject({ restart_count: 0 });
  });

  it('07 the master saw attempt 1, it failed and restarted as 2: stop(1) is fenced and attempt 2 keeps running', async () => {
    const task = await createTask();
    const { runId } = await attemptToken(task.id);
    await endRun(t.db, { runId, outcome: 'failed', error: 'nonzero_exit' });
    expect(await row(task.id)).toMatchObject({ current_attempt_no: 2, status: 'active' });
    const token = await masterToken();
    expect(
      errorOf(
        await callTool(web.url, token, 'direct_task', {
          task_id: task.id,
          action: 'stop',
          attempt_no: 1,
        }),
      ),
    ).toBe('fenced');
    expect((await attempts(task.id))[1]).toMatchObject({ attempt_no: 2, state: 'starting' });
  });

  it('stop without attempt_no is refused (validation_failed)', async () => {
    const task = await createTask();
    const token = await masterToken();
    expect(
      errorOf(await callTool(web.url, token, 'direct_task', { task_id: task.id, action: 'stop' })),
    ).toBe('validation_failed');
  });

  it('a stale attempt_no is fenced; restart of an active task is conflict', async () => {
    const task = await createTask();
    const token = await masterToken();
    expect(
      errorOf(
        await callTool(web.url, token, 'direct_task', {
          task_id: task.id,
          action: 'stop',
          attempt_no: 5,
        }),
      ),
    ).toBe('fenced');
    expect(
      errorOf(
        await callTool(web.url, token, 'direct_task', { task_id: task.id, action: 'restart' }, 2),
      ),
    ).toBe('conflict');
  });

  it('Q18: a run whose stored room generation is stale is stale_generation', async () => {
    const task = await createTask();
    const token = await masterToken();
    await t.db
      .updateTable('room')
      .set((eb) => ({ control_generation: eb('control_generation', '+', 1) }))
      .where('id', '=', r.roomId)
      .execute();
    expect(
      errorOf(
        await callTool(web.url, token, 'direct_task', {
          task_id: task.id,
          action: 'stop',
          attempt_no: 1,
        }),
      ),
    ).toBe('stale_generation');
    expect((await attempts(task.id))[0]?.state).toBe('starting');
  });

  it('an attempt run has no direct_task tool (only the room master has it)', async () => {
    const task = await createTask();
    const { token } = await attemptToken(task.id);
    expect(
      errorOf(
        await callTool(web.url, token, 'direct_task', {
          task_id: task.id,
          action: 'stop',
          attempt_no: 1,
        }),
      ),
    ).toBe('forbidden');
  });
});

describe('INV-18 bridge late results', () => {
  it('a fenced checkpoint is kept as attempt.late_result evidence once, and changes nothing', async () => {
    const task = await createTask();
    const { token } = await attemptToken(task.id);
    await t.db
      .updateTable('task')
      .set({ current_attempt_no: 2 })
      .where('id', '=', task.id)
      .execute();
    const args = { completed_steps: ['a'], next_step: 'late step' };
    for (const id of [1, 1]) {
      expect(errorOf(await callTool(web.url, token, 'checkpoint', args, id))).toBe('fenced');
    }
    const events = await t.db
      .selectFrom('event')
      .select('payload')
      .where('subject_id', '=', task.id)
      .where('kind', '=', 'attempt.late_result')
      .execute();
    expect(events).toHaveLength(1);
    expect(events[0]?.payload).toMatchObject({
      attemptNo: 1,
      source: 'bridge',
      tool: 'checkpoint',
    });
    expect((events[0]?.payload as { text: string }).text).toContain('late step');
    expect((await attempts(task.id))[0]?.checkpoint).toEqual({});
    expect((await row(task.id)).status).toBe('active');
  });
});
