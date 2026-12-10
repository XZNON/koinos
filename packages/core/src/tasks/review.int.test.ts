import { createTestDb, type TestDb } from '@koinos/db/testing';
import { taskRoom, type TaskRoom } from '@koinos/testkit';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTx } from '@koinos/db';
import { claimRun } from '../runs/claim.js';
import { endRun } from '../runs/end.js';
import { endAttemptCompleted } from './attempt-end.js';
import { acceptTaskCommand, cancelTaskCommand, createTaskCommand } from './commands.js';
import { addDependencyCommand, removeDependencyCommand } from './dependencies.js';
import { linkJiraCommand, unlinkJiraCommand } from './jira-link.js';
import { acceptResultCommand, reportTaskCommand, requestRevisionCommand } from './review.js';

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
const generation = async (): Promise<number> =>
  (
    await t.db
      .selectFrom('room')
      .select('control_generation')
      .where('id', '=', r.roomId)
      .executeTakeFirstOrThrow()
  ).control_generation;

async function create(over: Record<string, unknown> = {}) {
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
const row = (id: string) =>
  t.db.selectFrom('task').selectAll().where('id', '=', id).executeTakeFirstOrThrow();
const reportBody = () => ({
  commandKey: key(),
  summary: 'Done it',
  evidenceRefs: [],
  citedDecisionRevisionIds: [],
});
const runCount = async (taskId: string) =>
  (await t.db.selectFrom('run').select('id').where('task_id', '=', taskId).execute()).length;

describe('person report and review (DoD 5)', () => {
  it('accept → report → review → accept-result: done, with the result in the output room and P2s', async () => {
    const task = await create({
      assigneeId: r.assignee.principalId,
      reviewerId: r.reviewer.principalId,
    });
    await acceptTaskCommand(t.db, r.assignee.actor, task.id, { commandKey: key() });
    const active = await row(task.id);
    expect(active).toMatchObject({ status: 'active', current_attempt_no: 0 });
    // Only the assignee reports.
    await expect(
      reportTaskCommand(t.db, r.person.actor, task.id, reportBody()),
    ).rejects.toMatchObject({ code: 'forbidden' });
    const reported = await reportTaskCommand(t.db, r.assignee.actor, task.id, reportBody());
    expect(reported.body.status).toBe('review');
    const ev = await t.db
      .selectFrom('event')
      .select(['room_id', 'actor_principal_id'])
      .where('subject_id', '=', task.id)
      .where('kind', '=', 'task.reported')
      .executeTakeFirstOrThrow();
    expect(ev).toMatchObject({ room_id: r.roomId, actor_principal_id: r.assignee.principalId });
    const p2 = await t.db
      .selectFrom('notification')
      .select('priority')
      .where('subject_id', '=', task.id)
      .where('principal_id', '=', r.reviewer.principalId)
      .where('kind', '=', 'task.reported')
      .executeTakeFirstOrThrow();
    expect(p2.priority).toBe(2);
    // A non-reviewer cannot accept.
    await expect(
      acceptResultCommand(t.db, r.person.actor, task.id, { commandKey: key() }),
    ).rejects.toMatchObject({ code: 'forbidden' });
    const done = await acceptResultCommand(t.db, r.reviewer.actor, task.id, { commandKey: key() });
    expect(done.body.status).toBe('done');
    const toOwner = await t.db
      .selectFrom('notification')
      .select('priority')
      .where('subject_id', '=', task.id)
      .where('principal_id', '=', r.person.principalId)
      .where('kind', '=', 'task.result_accepted')
      .executeTakeFirstOrThrow();
    expect(toOwner.priority).toBe(2);
  });

  it('a report while not active is conflict; request-revision returns to active', async () => {
    const task = await create({
      assigneeId: r.assignee.principalId,
      reviewerId: r.reviewer.principalId,
    });
    await expect(
      reportTaskCommand(t.db, r.assignee.actor, task.id, reportBody()),
    ).rejects.toMatchObject({ code: 'conflict' });
    await acceptTaskCommand(t.db, r.assignee.actor, task.id, { commandKey: key() });
    await reportTaskCommand(t.db, r.assignee.actor, task.id, reportBody());
    const back = await requestRevisionCommand(t.db, r.reviewer.actor, task.id, {
      commandKey: key(),
      note: 'Add the postcode',
    });
    expect(back.body.status).toBe('active');
  });

  it('with no reviewer and artifact approval required, the owner accepts', async () => {
    const task = await create({
      assigneeId: r.assignee.principalId,
      completionRequires: ['work', 'artifact_approval'],
    });
    await acceptTaskCommand(t.db, r.assignee.actor, task.id, { commandKey: key() });
    expect(
      (await reportTaskCommand(t.db, r.assignee.actor, task.id, reportBody())).body.status,
    ).toBe('review');
    await expect(
      acceptResultCommand(t.db, r.assignee.actor, task.id, { commandKey: key() }),
    ).rejects.toMatchObject({ code: 'forbidden' });
    expect(
      (await acceptResultCommand(t.db, r.person.actor, task.id, { commandKey: key() })).body.status,
    ).toBe('done');
  });

  it('request-revision for an internal agent starts a new attempt and run', async () => {
    const task = await create({ assigneeId: r.devAgentId, reviewerId: r.reviewer.principalId });
    await withTx(t.db, (tx) =>
      endAttemptCompleted(tx, {
        workspaceId: r.workspaceId,
        taskId: task.id,
        attemptNo: 1,
        agentPrincipalId: r.devAgentId,
        report: { summary: 'first try' },
      }),
    );
    expect((await row(task.id)).status).toBe('review');
    await requestRevisionCommand(t.db, r.reviewer.actor, task.id, { commandKey: key() });
    expect(await row(task.id)).toMatchObject({ status: 'active', current_attempt_no: 2 });
    expect(await runCount(task.id)).toBe(2);
  });
});

describe('dependencies (DoD 4)', () => {
  const add = async (taskId: string, dependsOnTaskId: string) =>
    addDependencyCommand(t.db, r.person.actor, taskId, {
      commandKey: key(),
      controlGeneration: (await row(taskId)).control_generation,
      dependsOnTaskId,
    });

  it('an active task with no attempt waits on an open dependency and wakes when it is done', async () => {
    const a = await create({ assigneeId: r.assignee.principalId });
    const b = await create({ assigneeId: r.assignee.principalId });
    await acceptTaskCommand(t.db, r.assignee.actor, a.id, { commandKey: key() });
    await acceptTaskCommand(t.db, r.assignee.actor, b.id, { commandKey: key() });
    const waiting = await add(b.id, a.id);
    expect(waiting.body).toMatchObject({ status: 'waiting', waiting: { kind: 'dependency' } });
    await reportTaskCommand(t.db, r.assignee.actor, a.id, reportBody());
    expect((await row(b.id)).status).toBe('active');
    const wake = await t.db
      .selectFrom('notification')
      .select('priority')
      .where('subject_id', '=', b.id)
      .where('principal_id', '=', r.assignee.principalId)
      .where('kind', '=', 'task.active')
      .executeTakeFirstOrThrow();
    expect(wake.priority).toBe(2);
  });

  it('removing the last open dependency wakes the waiter', async () => {
    const a = await create();
    const b = await create({ assigneeId: r.assignee.principalId, dependsOn: [a.id] });
    await acceptTaskCommand(t.db, r.assignee.actor, b.id, { commandKey: key() });
    expect((await row(b.id)).status).toBe('waiting');
    await removeDependencyCommand(t.db, r.person.actor, b.id, a.id, {
      commandKey: key(),
      controlGeneration: (await row(b.id)).control_generation,
    });
    expect((await row(b.id)).status).toBe('active');
  });

  it('a cycle is conflict', async () => {
    const a = await create();
    const b = await create();
    const c = await create();
    await add(b.id, a.id);
    await add(c.id, b.id);
    await expect(add(a.id, c.id)).rejects.toMatchObject({ code: 'conflict' });
    await expect(add(a.id, a.id)).rejects.toMatchObject({ code: 'conflict' });
  });

  it('two concurrent opposite edges: exactly one wins', async () => {
    const a = await create();
    const b = await create();
    const out = await Promise.allSettled([add(a.id, b.id), add(b.id, a.id)]);
    expect(out.filter((o) => o.status === 'fulfilled')).toHaveLength(1);
    const edges = await t.db
      .selectFrom('task_dependency')
      .select('task_id')
      .where('task_id', 'in', [a.id, b.id])
      .execute();
    expect(edges).toHaveLength(1);
  });

  it('a stale controlGeneration is stale_generation and a non-controller is forbidden', async () => {
    const a = await create();
    const b = await create();
    await expect(
      addDependencyCommand(t.db, r.person.actor, b.id, {
        commandKey: key(),
        controlGeneration: 99,
        dependsOnTaskId: a.id,
      }),
    ).rejects.toMatchObject({ code: 'stale_generation' });
    await expect(
      addDependencyCommand(t.db, r.assignee.actor, b.id, {
        commandKey: key(),
        controlGeneration: 0,
        dependsOnTaskId: a.id,
      }),
    ).rejects.toMatchObject({ code: 'forbidden' });
  });

  it('a cancelled dependency is not done: the waiter stays waiting', async () => {
    const a = await create();
    const b = await create({ assigneeId: r.assignee.principalId, dependsOn: [a.id] });
    await acceptTaskCommand(t.db, r.assignee.actor, b.id, { commandKey: key() });
    await cancelTaskCommand(t.db, r.person.actor, a.id, { commandKey: key() });
    expect((await row(b.id)).status).toBe('waiting');
  });
});

describe('waiting on children and lost wakeups (review fixes)', () => {
  it('a completed attempt run with an open child parks the task; the child done wakes the parent (direct report and accept-result)', async () => {
    for (const viaReview of [false, true]) {
      const parent = await create({ assigneeId: r.devAgentId });
      const child = await create({
        parentTaskId: parent.id,
        assigneeId: r.assignee.principalId,
        ...(viaReview ? { reviewerId: r.reviewer.principalId } : {}),
      });
      await acceptTaskCommand(t.db, r.assignee.actor, child.id, { commandKey: key() });
      const run = await t.db
        .selectFrom('run')
        .select('id')
        .where('task_id', '=', parent.id)
        .executeTakeFirstOrThrow();
      await claimRun(t.db, run.id);
      await endRun(t.db, { runId: run.id, outcome: 'completed' });
      expect(await row(parent.id)).toMatchObject({ status: 'waiting', waiting_kind: 'dependency' });
      const attempt = await t.db
        .selectFrom('attempt')
        .select('state')
        .where('task_id', '=', parent.id)
        .executeTakeFirstOrThrow();
      // The attempt stays live while the task waits (05 Run outcomes, row 1).
      expect(['starting', 'running']).toContain(attempt.state);
      await reportTaskCommand(t.db, r.assignee.actor, child.id, reportBody());
      if (viaReview) {
        expect((await row(parent.id)).status).toBe('waiting');
        await acceptResultCommand(t.db, r.reviewer.actor, child.id, { commandKey: key() });
      }
      expect(await row(parent.id)).toMatchObject({ status: 'active', current_attempt_no: 1 });
      const queued = await t.db
        .selectFrom('run')
        .select('id')
        .where('task_id', '=', parent.id)
        .where('attempt_no', '=', 1)
        .where('state', '=', 'queued')
        .execute();
      expect(queued).toHaveLength(1);
    }
  });

  it('a dependency finishing while a dependency is being added does not lose the wakeup', async () => {
    const a = await create({ assigneeId: r.assignee.principalId });
    const b = await create({ assigneeId: r.assignee.principalId });
    await acceptTaskCommand(t.db, r.assignee.actor, a.id, { commandKey: key() });
    await acceptTaskCommand(t.db, r.assignee.actor, b.id, { commandKey: key() });
    let release: () => void = () => {};
    const gate = new Promise<void>((res) => (release = res));
    let locked: () => void = () => {};
    const held = new Promise<void>((res) => (locked = res));
    // The finisher holds the dependency row and commits `done` only after the adder has started.
    const finisher = withTx(t.db, async (tx) => {
      await tx.updateTable('task').set({ status: 'done' }).where('id', '=', a.id).execute();
      locked();
      await gate;
    });
    await held;
    const adder = addDependencyCommand(t.db, r.person.actor, b.id, {
      commandKey: key(),
      controlGeneration: (await row(b.id)).control_generation,
      dependsOnTaskId: a.id,
    });
    await new Promise((res) => setTimeout(res, 300));
    release();
    await Promise.all([finisher, adder]);
    expect((await row(b.id)).status).toBe('active');
  });
});

describe('a parent waits for every child and dependency to be done', () => {
  it('a cancelled child leaves the parent waiting with one P1; only the last open child and dependency wake it', async () => {
    const dep = await create({ assigneeId: r.assignee.principalId });
    const parent = await create({ assigneeId: r.devAgentId });
    const c1 = await create({ parentTaskId: parent.id, assigneeId: r.assignee.principalId });
    const c2 = await create({ parentTaskId: parent.id });
    await acceptTaskCommand(t.db, r.assignee.actor, dep.id, { commandKey: key() });
    await acceptTaskCommand(t.db, r.assignee.actor, c1.id, { commandKey: key() });
    const run = await t.db
      .selectFrom('run')
      .select('id')
      .where('task_id', '=', parent.id)
      .executeTakeFirstOrThrow();
    await claimRun(t.db, run.id);
    await addDependencyCommand(t.db, r.person.actor, parent.id, {
      commandKey: key(),
      controlGeneration: 0,
      dependsOnTaskId: dep.id,
    });
    await endRun(t.db, { runId: run.id, outcome: 'completed' });
    expect((await row(parent.id)).status).toBe('waiting');
    await cancelTaskCommand(t.db, r.person.actor, c2.id, { commandKey: key() });
    const p1 = await t.db
      .selectFrom('notification')
      .select('priority')
      .where('subject_id', '=', parent.id)
      .where('kind', '=', 'task.child_cancelled')
      .execute();
    expect(p1).toEqual([{ priority: 1 }]);
    await reportTaskCommand(t.db, r.assignee.actor, c1.id, reportBody());
    expect((await row(parent.id)).status).toBe('waiting'); // dependency and the cancelled child are not done
    await reportTaskCommand(t.db, r.assignee.actor, dep.id, reportBody());
    expect((await row(parent.id)).status).toBe('waiting'); // the cancelled child never becomes done
  });

  it('a report while the task is waiting with a current attempt is conflict, not fenced', async () => {
    const parent = await create({ assigneeId: r.devAgentId });
    await create({ parentTaskId: parent.id });
    const run = await t.db
      .selectFrom('run')
      .select('id')
      .where('task_id', '=', parent.id)
      .executeTakeFirstOrThrow();
    await claimRun(t.db, run.id);
    await endRun(t.db, { runId: run.id, outcome: 'completed' });
    expect((await row(parent.id)).status).toBe('waiting');
    await expect(
      withTx(t.db, (tx) =>
        endAttemptCompleted(tx, {
          workspaceId: r.workspaceId,
          taskId: parent.id,
          attemptNo: 1,
          agentPrincipalId: r.devAgentId,
          report: { summary: 'late' },
        }),
      ),
    ).rejects.toMatchObject({ code: 'conflict' });
  });
});

describe('jira link', () => {
  it('links and unlinks the issue key with an event', async () => {
    const a = await create();
    const linked = await linkJiraCommand(t.db, r.person.actor, a.id, {
      commandKey: key(),
      controlGeneration: 0,
      issueKey: 'CKO-1',
    });
    expect(linked.body.jiraIssueKey).toBe('CKO-1');
    const gone = await unlinkJiraCommand(t.db, r.person.actor, a.id, {
      commandKey: key(),
      controlGeneration: 0,
    });
    expect(gone.body.jiraIssueKey).toBeNull();
    const kinds = await t.db
      .selectFrom('event')
      .select('kind')
      .where('subject_id', '=', a.id)
      .where('kind', 'like', 'task.jira_%')
      .orderBy('seq')
      .execute();
    expect(kinds.map((k) => k.kind)).toEqual(['task.jira_linked', 'task.jira_unlinked']);
  });
});
