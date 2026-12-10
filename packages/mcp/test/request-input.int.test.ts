import { claimRun, createTaskCommand } from '@koinos/core';
import { taskRoom, type TaskRoom } from '@koinos/testkit';
import { createTestDb, startWebApp, type TestDb, type WebApp } from '@koinos/testkit/web-app';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { callTool, rpc } from './helpers.js';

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

async function attemptToken() {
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
  const run = await t.db
    .selectFrom('run')
    .select('id')
    .where('task_id', '=', out.body.id)
    .executeTakeFirstOrThrow();
  const claimed = await claimRun(t.db, run.id);
  if (claimed.status !== 'claimed') throw new Error(claimed.status);
  // The first authenticated request makes the run and its attempt `running` (07 Readiness).
  await rpc(web.url, claimed.token, 'tools/list');
  return { taskId: out.body.id, token: claimed.token, runId: run.id };
}

const lateResults = (taskId: string) =>
  t.db
    .selectFrom('event')
    .select('payload')
    .where('subject_id', '=', taskId)
    .where('kind', '=', 'attempt.late_result')
    .execute();

describe('request_input over MCP', () => {
  it('asks the person and parks the task', async () => {
    const a = await attemptToken();
    const out = await callTool(web.url, a.token, 'request_input', {
      person_id: r.assignee.principalId,
      question: 'Which format?',
    });
    expect(out.body.result?.isError).toBeUndefined();
    const row = await t.db
      .selectFrom('task')
      .select(['status', 'waiting_kind', 'waiting_on_principal_id'])
      .where('id', '=', a.taskId)
      .executeTakeFirstOrThrow();
    expect(row).toEqual({
      status: 'waiting',
      waiting_kind: 'input',
      waiting_on_principal_id: r.assignee.principalId,
    });
  });

  it('INV-18 from a non-current attempt it is fenced, changes nothing and is kept once as late_result evidence', async () => {
    const a = await attemptToken();
    await t.db
      .updateTable('task')
      .set({ current_attempt_no: 2 })
      .where('id', '=', a.taskId)
      .execute();
    const args = { person_id: r.assignee.principalId, question: 'Which format?' };
    const out = await callTool(web.url, a.token, 'request_input', args, 5);
    expect(out.body.result?.structuredContent?.error?.code).toBe('fenced');
    await callTool(web.url, a.token, 'request_input', args, 5);
    const row = await t.db
      .selectFrom('task')
      .select(['status', 'waiting_kind'])
      .where('id', '=', a.taskId)
      .executeTakeFirstOrThrow();
    expect(row).toEqual({ status: 'active', waiting_kind: null });
    expect(
      await t.db.selectFrom('message').select('id').where('run_id', '=', a.runId).execute(),
    ).toHaveLength(0);
    const late = await lateResults(a.taskId);
    expect(late).toHaveLength(1);
    expect(late[0]?.payload).toMatchObject({ tool: 'request_input', source: 'bridge' });
  });

  it('a person without direct access is forbidden and no late result is written', async () => {
    const a = await attemptToken();
    const out = await callTool(web.url, a.token, 'request_input', {
      person_id: r.stranger.principalId,
      question: 'Hello?',
    });
    expect(out.body.result?.structuredContent?.error?.code).toBe('forbidden');
    expect(await lateResults(a.taskId)).toHaveLength(0);
  });
});
