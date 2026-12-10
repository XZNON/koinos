import { claimRun, createTaskCommand, postMessageCommand } from '@koinos/core';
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

async function createTask(over: Record<string, unknown> = {}) {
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

/** The claimed token of the current attempt run of an accepted task. */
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

async function masterToken(text = 'check this'): Promise<string> {
  // One live run per (room, agent): close the earlier tests' master runs and requests first.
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
    body: text,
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

const verifyInput = (over: Record<string, unknown> = {}) => ({
  title: 'Verify the form',
  brief: 'Check the checkout form',
  expected_result: 'A finding',
  kind: 'verify',
  assignee_id: r.qaAgentId,
  ...over,
});

const tasksBy = (agentId: string) =>
  t.db.selectFrom('task').selectAll().where('created_by', '=', agentId).execute();

describe('delegate', () => {
  it('INV-07 a reply run delegates verify to QA: root task, requester owns it, grant is requested ∩ caller ∩ assignee', async () => {
    const token = await masterToken();
    const out = await callTool(
      web.url,
      token,
      'delegate',
      verifyInput({ tool_grant: ['get', 'report', 'save_draft', 'direct_task', 'propose_send'] }),
    );
    expect(out.body.result?.isError).toBeUndefined();
    const sc = out.body.result?.structuredContent as { task_id: string; status: string };
    expect(sc.status).toBe('active');
    const task = await t.db
      .selectFrom('task')
      .selectAll()
      .where('id', '=', sc.task_id)
      .executeTakeFirstOrThrow();
    expect(task).toMatchObject({
      depth: 0,
      parent_task_id: null,
      owner_principal_id: r.person.principalId,
      created_by: r.masterAgentId,
      room_id: r.roomId,
      output_room_id: r.roomId,
      current_attempt_no: 1,
    });
    // Never wider than the caller or the assignee: save_draft, direct_task and propose_send are dropped.
    // Stored grant = requested ∩ caller ∩ assignee over delegable tools: always ⊆ the caller's run grant.
    expect([...(task.tool_grant ?? [])].sort()).toEqual(['get']);
    const caller = await t.db
      .selectFrom('run')
      .select('tool_grant')
      .where('agent_principal_id', '=', r.masterAgentId)
      .orderBy('created_at', 'desc')
      .executeTakeFirstOrThrow();
    for (const tool of task.tool_grant ?? []) expect(caller.tool_grant).toContain(tool);
    const runs = await t.db.selectFrom('run').selectAll().where('task_id', '=', task.id).execute();
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({
      audience_room_id: r.roomId,
      acting_for_principal_id: r.person.principalId,
    });
  });

  it('INV-24 a replayed delegate (same JSON-RPC id) creates one task', async () => {
    const token = await masterToken();
    const first = await callTool(web.url, token, 'delegate', verifyInput({ title: 'Once' }), 'd-1');
    const again = await callTool(web.url, token, 'delegate', verifyInput({ title: 'Once' }), 'd-1');
    expect(again.body.result?.structuredContent).toEqual(first.body.result?.structuredContent);
    const once = (await tasksBy(r.masterAgentId)).filter((x) => x.title === 'Once');
    expect(once).toHaveLength(1);
  });

  it('D05 an unsuitable assignee leaves the task unassigned with a P1 to owner', async () => {
    const token = await masterToken();
    const out = await callTool(
      web.url,
      token,
      'delegate',
      verifyInput({ title: 'Wrong agent', assignee_id: r.devAgentId }),
    );
    expect((out.body.result?.structuredContent as { status: string }).status).toBe('unassigned');
    const task = (await tasksBy(r.masterAgentId)).find((x) => x.title === 'Wrong agent');
    const note = await t.db
      .selectFrom('notification')
      .select('priority')
      .where('subject_id', '=', task?.id ?? '')
      .where('kind', '=', 'task.unsuitable')
      .where('principal_id', '=', r.person.principalId)
      .executeTakeFirstOrThrow();
    expect(note.priority).toBe(1);
  });

  it('INV-07 depth 3 is refused with limit_exceeded and exactly one P1, also on replay', async () => {
    const t0 = await createTask();
    const t1 = await createTask({ parentTaskId: t0.id });
    const t2 = await createTask({ parentTaskId: t1.id, assigneeId: r.devAgentId });
    expect(t2.depth).toBe(2);
    const { token } = await attemptToken(t2.id);
    const before = (await tasksBy(r.devAgentId)).length;
    const first = await callTool(web.url, token, 'delegate', verifyInput(), 'deep');
    expect(first.body.result?.structuredContent?.error?.code).toBe('limit_exceeded');
    const again = await callTool(web.url, token, 'delegate', verifyInput(), 'deep');
    expect(again.body.result?.structuredContent?.error?.code).toBe('limit_exceeded');
    expect((await tasksBy(r.devAgentId)).length).toBe(before);
    const notes = await t.db
      .selectFrom('notification')
      .select(['priority', 'principal_id'])
      .where('subject_id', '=', t2.id)
      .where('kind', '=', 'limit_exceeded.delegation_depth')
      .execute();
    expect(notes).toEqual([{ priority: 1, principal_id: r.person.principalId }]);
  });

  it('INV-07 a child of a task run is a child of that task, one level deeper, in the run audience room', async () => {
    const t0 = await createTask({ assigneeId: r.devAgentId });
    const { token } = await attemptToken(t0.id);
    const out = await callTool(web.url, token, 'delegate', verifyInput({ title: 'Child' }));
    const child = (await tasksBy(r.devAgentId)).find((x) => x.title === 'Child');
    expect(out.body.result?.isError).toBeUndefined();
    expect(child).toMatchObject({
      parent_task_id: t0.id,
      depth: 1,
      room_id: r.roomId,
      owner_principal_id: r.person.principalId,
    });
  });

  it('INV-10 a read-only run has no delegate tool and cannot call it', async () => {
    const token = await masterToken();
    await t.db
      .updateTable('run')
      .set({ read_only: true, tool_grant: ['get', 'reply'] })
      .where('token_hash', 'is not', null)
      .where('state', '=', 'starting')
      .where('agent_principal_id', '=', r.masterAgentId)
      .execute();
    const list = await rpc(web.url, token, 'tools/list');
    expect(list.body.result?.tools?.map((x) => x.name).sort()).toEqual(['get', 'reply']);
    const out = await callTool(web.url, token, 'delegate', verifyInput());
    expect(out.body.result?.structuredContent?.error?.code).toBe('forbidden');
  });
});

describe('report', () => {
  it('ends the attempt completed, the task done, and the finding is in the output room', async () => {
    const task = await createTask({ assigneeId: r.qaAgentId, kind: 'verify', team: 'qa' });
    const { token } = await attemptToken(task.id);
    const out = await callTool(web.url, token, 'report', {
      summary: 'The form drops the postcode',
      outcome: 'fail',
    });
    expect(out.body.result?.structuredContent).toEqual({ task_status: 'done' });
    const attempt = await t.db
      .selectFrom('attempt')
      .select(['state', 'outcome'])
      .where('task_id', '=', task.id)
      .executeTakeFirstOrThrow();
    expect(attempt).toEqual({ state: 'ended', outcome: 'completed' });
    const ev = await t.db
      .selectFrom('event')
      .select(['room_id', 'actor_principal_id', 'payload'])
      .where('subject_id', '=', task.id)
      .where('kind', '=', 'task.reported')
      .executeTakeFirstOrThrow();
    expect(ev).toMatchObject({ room_id: r.roomId, actor_principal_id: r.qaAgentId });
    expect(ev.payload).toMatchObject({ summary: 'The form drops the postcode', outcome: 'fail' });
  });

  it('INV-18 a report from a non-current attempt is fenced and changes nothing', async () => {
    const task = await createTask({ assigneeId: r.qaAgentId, kind: 'verify', team: 'qa' });
    const { token } = await attemptToken(task.id);
    await t.db
      .updateTable('task')
      .set({ current_attempt_no: 2 })
      .where('id', '=', task.id)
      .execute();
    const out = await callTool(web.url, token, 'report', { summary: 'late' });
    expect(out.body.result?.structuredContent?.error?.code).toBe('fenced');
    const row = await t.db
      .selectFrom('task')
      .select(['status', 'result'])
      .where('id', '=', task.id)
      .executeTakeFirstOrThrow();
    expect(row).toEqual({ status: 'active', result: null });
    const events = await t.db
      .selectFrom('event')
      .select('id')
      .where('subject_id', '=', task.id)
      .where('kind', '=', 'task.reported')
      .execute();
    expect(events).toHaveLength(0);
  });

  it('a reply run has no report tool', async () => {
    const token = await masterToken();
    const out = await callTool(web.url, token, 'report', { summary: 'x' });
    expect(out.body.result?.structuredContent?.error?.code).toBe('forbidden');
  });
});
