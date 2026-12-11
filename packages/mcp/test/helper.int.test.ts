import {
  assignTaskCommand,
  cancelTaskCommand,
  claimRun,
  createTaskCommand,
  failTaskCommand,
  getAgent,
  removeMemberCommand,
  postMessageCommand,
} from '@koinos/core';
import { memberWithHome, taskRoom, type TaskRoom } from '@koinos/testkit';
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
const generation = async (): Promise<number> =>
  (
    await t.db
      .selectFrom('room')
      .select('control_generation')
      .where('id', '=', r.roomId)
      .executeTakeFirstOrThrow()
  ).control_generation;

async function createTask(over: Record<string, unknown> = {}) {
  const out = await createTaskCommand(t.db, r.person.actor, r.roomId, {
    commandKey: key(),
    controlGeneration: await generation(),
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

async function attemptToken(taskId: string): Promise<string> {
  const run = await t.db
    .selectFrom('run')
    .select('id')
    .where('task_id', '=', taskId)
    .orderBy('created_at', 'desc')
    .executeTakeFirstOrThrow();
  const claimed = await claimRun(t.db, run.id);
  if (claimed.status !== 'claimed') throw new Error(claimed.status);
  return claimed.token;
}

/** A claimed reply run of the room master; `grant` replaces the run's tool grant when given. */
async function masterToken(grant?: string[]): Promise<{ token: string; replyRequestId: string }> {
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
    body: 'please get help',
    addressedIds: [r.masterAgentId],
  });
  const replyRequestId = out.body.replyRequests[0]?.id ?? '';
  const run = await t.db
    .selectFrom('run')
    .select('id')
    .where('reply_request_id', '=', replyRequestId)
    .executeTakeFirstOrThrow();
  const claimed = await claimRun(t.db, run.id);
  if (claimed.status !== 'claimed') throw new Error(claimed.status);
  if (grant) {
    await t.db.updateTable('run').set({ tool_grant: grant }).where('id', '=', run.id).execute();
  }
  return { token: claimed.token, replyRequestId };
}

const helperInput = (over: Record<string, unknown> = {}) => ({
  title: 'Check the form',
  brief: 'Check the checkout form',
  expected_result: 'A finding',
  kind: 'work',
  helper: { name: 'Form checker', duty: 'Look at the form and say what is wrong.' },
  ...over,
});

async function delegateHelper(token: string, over: Record<string, unknown> = {}, id = key()) {
  const out = await callTool(web.url, token, 'delegate', helperInput(over), id);
  return {
    out,
    sc: out.body.result?.structuredContent as { task_id: string; status: string } & {
      error?: { code: string };
    },
  };
}

const taskRow = (id: string) =>
  t.db.selectFrom('task').selectAll().where('id', '=', id).executeTakeFirstOrThrow();
const definitionOf = (principalId: string) =>
  t.db
    .selectFrom('agent_definition')
    .selectAll()
    .where('principal_id', '=', principalId)
    .orderBy('version', 'desc')
    .executeTakeFirstOrThrow();
const rowsOf = (principalId: string) =>
  t.db.selectFrom('room_member').selectAll().where('principal_id', '=', principalId).execute();

describe('delegate with a helper (INV-31, INV-07)', () => {
  it('creates a task-scoped agent from the worker template, with one direct row in the task room', async () => {
    await t.db
      .updateTable('agent_definition')
      .set({ model_route: 'turns.caller' })
      .where('principal_id', '=', r.masterAgentId)
      .execute();
    const { token, replyRequestId } = await masterToken();
    const { sc } = await delegateHelper(token);
    expect(sc.error).toBeUndefined();
    expect(sc.status).toBe('active');
    const task = await taskRow(sc.task_id);
    expect(task).toMatchObject({
      created_by: r.masterAgentId,
      owner_principal_id: r.person.principalId,
      room_id: r.roomId,
      parent_task_id: null,
      delegated_from_reply_request_id: replyRequestId,
      current_attempt_no: 1,
    });
    const helperId = task.assignee_principal_id ?? '';
    const principal = await t.db
      .selectFrom('principal')
      .select(['display_name', 'kind'])
      .where('id', '=', helperId)
      .executeTakeFirstOrThrow();
    expect(principal).toEqual({ display_name: 'Form checker', kind: 'agent' });
    const def = await definitionOf(helperId);
    expect(def).toMatchObject({
      version: 1,
      kind: 'specialist',
      template_key: 'worker',
      scope: 'task',
      task_id: sc.task_id,
      room_id: null,
      house_id: null,
      team: null,
      accepts: ['work'],
      direction: 'Look at the form and say what is wrong.',
      created_by: r.masterAgentId,
      model_route: 'turns.caller',
      status: 'ready',
    });
    // Every tool is within the worker template's; the structural tools come from the template.
    expect([...def.tool_grant].sort()).toEqual(
      ['checkpoint', 'get', 'reply', 'report', 'request_input', 'save_draft'].sort(),
    );
    const rows = await rowsOf(helperId);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      room_id: r.roomId,
      access: 'direct',
      roles: [],
      added_by: r.masterAgentId,
    });
  });

  it('a verify task takes the reviewer template', async () => {
    const { token } = await masterToken();
    const { sc } = await delegateHelper(token, { kind: 'verify' });
    const task = await taskRow(sc.task_id);
    const def = await definitionOf(task.assignee_principal_id ?? '');
    expect(def).toMatchObject({ template_key: 'reviewer', accepts: ['verify'] });
    expect(def.tool_grant).not.toContain('save_draft');
  });

  it('INV-01 any field but name and duty inside helper, or both or neither of assignee and helper, is validation_failed', async () => {
    const { token } = await masterToken();
    const before = await t.db.selectFrom('principal').select('id').execute();
    for (const bad of [
      { helper: { name: 'X', duty: 'Y', kind: 'review' } },
      { helper: { name: 'X', duty: 'Y', model_route: 'turns.big' } },
      { helper: { name: 'X', duty: 'Y', tool_grant: ['delegate'] } },
      { helper: { name: '', duty: 'Y' } },
      { helper: { name: 'X' } },
      { assignee_id: r.devAgentId },
    ]) {
      const { sc } = await delegateHelper(token, bad);
      expect(sc.error?.code, JSON.stringify(bad)).toBe('validation_failed');
    }
    const neither = await callTool(web.url, token, 'delegate', {
      ...helperInput(),
      helper: undefined,
    });
    expect(neither.body.result?.structuredContent?.error?.code).toBe('validation_failed');
    // Nothing was created by the refusals.
    expect(await t.db.selectFrom('principal').select('id').execute()).toHaveLength(before.length);
  });

  it('INV-07 the grant is requested ∩ the caller ∩ the template; a tool outside the caller or the template is not granted', async () => {
    const { token } = await masterToken(['get', 'reply', 'delegate', 'propose_send']);
    const { sc } = await delegateHelper(token, {
      tool_grant: ['get', 'save_draft', 'delegate', 'propose_send', 'direct_task'],
    });
    const task = await taskRow(sc.task_id);
    const def = await definitionOf(task.assignee_principal_id ?? '');
    // `save_draft` is the template's but not the caller's; `delegate` and `propose_send` are not the template's.
    expect([...def.tool_grant].sort()).toEqual(['checkpoint', 'get', 'report', 'request_input']);
    expect(task.tool_grant).toEqual(['get']);
  });

  it('INV-24 a replayed delegate creates one helper', async () => {
    const { token } = await masterToken();
    const first = await delegateHelper(token, { title: 'Once' }, 'helper-1');
    const again = await delegateHelper(token, { title: 'Once' }, 'helper-1');
    expect(again.sc).toEqual(first.sc);
    const tasks = await t.db
      .selectFrom('task')
      .select('assignee_principal_id')
      .where('title', '=', 'Once')
      .execute();
    expect(tasks).toHaveLength(1);
    const helpers = await t.db
      .selectFrom('agent_definition')
      .select('id')
      .where('task_id', '=', first.sc.task_id)
      .execute();
    expect(helpers).toHaveLength(1);
  });

  it('INV-07 a helper counts toward depth: depth 3 is limit_exceeded', async () => {
    const t0 = await createTask();
    const t1 = await createTask({ parentTaskId: t0.id });
    const t2 = await createTask({ parentTaskId: t1.id, assigneeId: r.devAgentId });
    const token = await attemptToken(t2.id);
    const { sc } = await delegateHelper(token);
    expect(sc.error?.code).toBe('limit_exceeded');
  });
});

describe('the helper limit (INV-08)', () => {
  it('a 4th open helper under one reply request is limit_exceeded with a P1; a finished one frees a place', async () => {
    const { token, replyRequestId } = await masterToken();
    const made: string[] = [];
    for (let i = 0; i < 3; i += 1) {
      const { sc } = await delegateHelper(token, { title: `Limited ${i}` });
      expect(sc.error).toBeUndefined();
      made.push(sc.task_id);
    }
    const fourth = await delegateHelper(token, { title: 'Limited 3' }, 'fourth');
    expect(fourth.sc.error?.code).toBe('limit_exceeded');
    const again = await delegateHelper(token, { title: 'Limited 3' }, 'fourth');
    expect(again.sc.error?.code).toBe('limit_exceeded');
    const notes = await t.db
      .selectFrom('notification')
      .select(['priority', 'principal_id'])
      .where('subject_id', '=', replyRequestId)
      .where('kind', '=', 'limit_exceeded.helper_limit')
      .execute();
    expect(notes).toEqual([{ priority: 1, principal_id: r.person.principalId }]);
    expect(
      await t.db.selectFrom('task').select('id').where('title', '=', 'Limited 3').execute(),
    ).toHaveLength(0);

    await cancelTaskCommand(t.db, r.person.actor, made[0] ?? '', { commandKey: key() });
    const fifth = await delegateHelper(token, { title: 'Limited 4' });
    expect(fifth.sc.error).toBeUndefined();
  });

  it('counts per parent task: 3 open helper tasks under one task, a 4th is refused with a P1', async () => {
    const parent = await createTask({ assigneeId: r.devAgentId });
    const token = await attemptToken(parent.id);
    for (let i = 0; i < 3; i += 1) {
      const { sc } = await delegateHelper(token, { title: `Child ${i}` });
      expect(sc.error).toBeUndefined();
      expect((await taskRow(sc.task_id)).parent_task_id).toBe(parent.id);
    }
    const fourth = await delegateHelper(token, { title: 'Child 3' });
    expect(fourth.sc.error?.code).toBe('limit_exceeded');
    const notes = await t.db
      .selectFrom('notification')
      .select('priority')
      .where('subject_id', '=', parent.id)
      .where('kind', '=', 'limit_exceeded.helper_limit')
      .execute();
    expect(notes).toEqual([{ priority: 1 }]);
  });

  it('concurrent delegates cannot exceed the limit', async () => {
    const { token } = await masterToken();
    const results = await Promise.all(
      Array.from({ length: 5 }, (_, i) => delegateHelper(token, { title: `Race ${i}` })),
    );
    expect(results.filter((x) => !x.sc.error)).toHaveLength(3);
    expect(results.filter((x) => x.sc.error?.code === 'limit_exceeded')).toHaveLength(2);
  });
});

describe('helper end (INV-31)', () => {
  async function newHelperTask() {
    const { token } = await masterToken();
    const { sc } = await delegateHelper(token, { title: `End ${crypto.randomUUID()}` });
    const task = await taskRow(sc.task_id);
    return { task, helperId: task.assignee_principal_id ?? '' };
  }

  async function expectRetired(taskId: string, helperId: string) {
    expect(await rowsOf(helperId)).toHaveLength(0);
    expect((await definitionOf(helperId)).status).toBe('retired');
    const events = await t.db
      .selectFrom('event')
      .select(['room_id', 'seq'])
      .where('kind', '=', 'agent.retired')
      .where('subject_id', '=', helperId)
      .execute();
    expect(events).toHaveLength(1);
    expect(events[0]?.room_id).toBe(r.roomId);
    const status = await t.db
      .selectFrom('event')
      .select('seq')
      .where('kind', '=', 'task.status_changed')
      .where('subject_id', '=', taskId)
      .orderBy('seq', 'desc')
      .executeTakeFirstOrThrow();
    // Written in the same transaction as the task's end: after the status event, before any later one.
    expect(Number(events[0]?.seq)).toBeGreaterThan(Number(status.seq));
  }

  it('done: the helper reports and its row and definition are gone in the same transaction', async () => {
    const { task, helperId } = await newHelperTask();
    const token = await attemptToken(task.id);
    const out = await callTool(web.url, token, 'report', { summary: 'The form is fine' });
    expect(out.body.result?.structuredContent).toEqual({ task_status: 'done' });
    await expectRetired(task.id, helperId);
  });

  it('cancelled', async () => {
    const { task, helperId } = await newHelperTask();
    await cancelTaskCommand(t.db, r.person.actor, task.id, { commandKey: key() });
    await expectRetired(task.id, helperId);
  });

  it('failed', async () => {
    const { task, helperId } = await newHelperTask();
    await failTaskCommand(t.db, r.person.actor, task.id, { commandKey: key() });
    await expectRetired(task.id, helperId);
  });

  it('assigned to another principal', async () => {
    const { task, helperId } = await newHelperTask();
    // Assign is allowed from `recovering` (05): the attempt failed and no live attempt is left.
    await t.db
      .updateTable('attempt')
      .set({ state: 'ended', outcome: 'failed' })
      .where('task_id', '=', task.id)
      .execute();
    await t.db
      .updateTable('task')
      .set({ status: 'recovering' })
      .where('id', '=', task.id)
      .execute();
    const out = await assignTaskCommand(t.db, r.person.actor, task.id, {
      commandKey: key(),
      controlGeneration: task.control_generation,
      assigneeId: r.assignee.principalId,
    });
    expect(out.body.assignee?.id).toBe(r.assignee.principalId);
    await expectRetired(task.id, helperId);
  });

  it('assigning another task to a helper leaves it unassigned (suitable only for its own task)', async () => {
    const { helperId } = await newHelperTask();
    const other = await createTask({ title: 'Someone else task' });
    const out = await assignTaskCommand(t.db, r.person.actor, other.id, {
      commandKey: key(),
      controlGeneration: other.controlGeneration,
      assigneeId: helperId,
    });
    expect(out.body.status).toBe('unassigned');
    expect(out.body.assignee).toBeNull();
    expect(await rowsOf(helperId)).toHaveLength(1);
  });

  it('INV-31 removing a live helper from the room by hand is a conflict and changes nothing', async () => {
    const { helperId } = await newHelperTask();
    await expect(
      removeMemberCommand(t.db, r.person.actor, r.roomId, helperId, key()),
    ).rejects.toMatchObject({ code: 'conflict' });
    expect(await rowsOf(helperId)).toHaveLength(1);
    expect((await definitionOf(helperId)).status).toBe('ready');
  });

  it('INV-09 an @mention of a helper activates nobody, and it is no part of R1', async () => {
    const { helperId } = await newHelperTask();
    const before = await t.db.selectFrom('reply_request').select('id').execute();
    const out = await postMessageCommand(t.db, r.person.actor, r.roomId, {
      commandKey: key(),
      body: 'hello helper',
      addressedIds: [helperId],
    });
    expect(out.body.replyRequests).toEqual([]);
    expect(await t.db.selectFrom('reply_request').select('id').execute()).toHaveLength(
      before.length,
    );
    const reply = await postMessageCommand(t.db, r.person.actor, r.roomId, {
      commandKey: key(),
      body: 'and the master',
      addressedIds: [helperId, r.masterAgentId],
    });
    expect(reply.body.replyRequests.map((x) => x.agent.id)).toEqual([r.masterAgentId]);
  });
});

describe('a person creates a task with a helper (POST /rooms/:id/tasks)', () => {
  it('uses the template default route and the template grant; the person is its creator', async () => {
    const task = await createTask({ helper: { name: 'Painter', duty: 'Paint the form' } });
    expect(task.status).toBe('active');
    const row = await taskRow(task.id);
    expect(row.created_by).toBe(r.person.principalId);
    const def = await definitionOf(row.assignee_principal_id ?? '');
    expect(def).toMatchObject({
      scope: 'task',
      template_key: 'worker',
      model_route: 'turns.default',
      created_by: r.person.principalId,
      direction: 'Paint the form',
    });
    const card = await getAgent(t.db, r.person.actor, row.assignee_principal_id ?? '');
    expect(card.task).toEqual({ id: task.id, title: 'Build' });
    expect(card.scope).toBe('task');
    expect(task.assignee?.helper).toEqual({
      by: { id: r.person.principalId, displayName: String(task.owner.displayName) },
      retired: false,
    });
  });

  it('both assigneeId and helper is validation_failed; extra fields in helper too', async () => {
    await expect(
      createTask({ assigneeId: r.devAgentId, helper: { name: 'A', duty: 'B' } }),
    ).rejects.toMatchObject({ code: 'validation_failed' });
  });

  it('INV-06 a Home has no helpers', async () => {
    const m = await memberWithHome(t.db);
    await expect(
      createTaskCommand(t.db, m.actor, m.homeRoomId, {
        commandKey: key(),
        controlGeneration: 0,
        kind: 'work',
        title: 'Home helper',
        brief: 'b',
        expectedResult: 'e',
        completionRequires: ['work'],
        dependsOn: [],
        helper: { name: 'A', duty: 'B' },
      }),
    ).rejects.toMatchObject({ code: 'validation_failed' });
  });
});
