import { createTestDb, type TestDb } from '@koinos/db/testing';
import { personWithPat, taskRoom, type TaskRoom } from '@koinos/testkit';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { listMessages } from '../chat/messages.js';
import { authenticatePat, type PatAuth } from '../pat/token.js';
import { assignTaskCommand, createTaskCommand } from './commands.js';
import { claimTask, releaseTask, renewLease } from './external.js';
import { patReport } from './pat-bridge.js';
import { requestRevisionCommand } from './review.js';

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
const min = (n: number): Date => new Date(T0.getTime() + n * 60_000);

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
    title: 'Fix the form',
    brief: 'Fix it',
    expectedResult: 'A fixed form',
    completionRequires: ['work'],
    dependsOn: [],
  });
  return out.body.id;
}
async function patFor(): Promise<PatAuth> {
  const p = await personWithPat(t.db, { person: r.person });
  const auth = await authenticatePat(t.db, p.token, new Date());
  if (!auth) throw new Error('pat did not authenticate');
  return auth;
}
const claim = (auth: PatAuth, taskId: string, now = T0) =>
  claimTask(t.db, auth, { command_key: key(), task_id: taskId }, now);
const taskRow = (id: string) =>
  t.db.selectFrom('task').selectAll().where('id', '=', id).executeTakeFirstOrThrow();
const events = (taskId: string, kind: string) =>
  t.db
    .selectFrom('event')
    .selectAll()
    .where('subject_id', '=', taskId)
    .where('kind', '=', kind)
    .execute();
const code = (p: Promise<unknown>) =>
  p.then(
    () => 'ok',
    (e: { code?: string }) => e.code ?? 'error',
  );

describe('S11b review fixes', () => {
  it('request_revision on an external assignee re-offers it with a P2 to its person; claim works; reassign returns to Assign', async () => {
    const auth = await patFor();
    const id = await newTask();
    await t.db
      .updateTable('task')
      .set({
        reviewer_principal_id: r.reviewer.principalId,
      })
      .where('id', '=', id)
      .execute();
    await claim(auth, id);
    await patReport(
      t.db,
      auth,
      {
        command_key: key(),
        task_id: id,
        attempt_no: 1,
        summary: 'Done',
        evidence_refs: [],
        cited_decision_revision_ids: [],
      },
      min(1),
    );
    expect((await taskRow(id)).status).toBe('review');
    await requestRevisionCommand(t.db, r.reviewer.actor, id, { commandKey: key() });
    const row = await taskRow(id);
    expect([row.status, row.assignee_principal_id]).toEqual(['offered', auth.agent.principalId]);
    const n = await t.db
      .selectFrom('notification')
      .select(['principal_id', 'priority'])
      .where('subject_id', '=', id)
      .where('kind', '=', 'task.offered')
      .execute();
    expect(n).toContainEqual({ principal_id: r.person.principalId, priority: 2 });
    expect((await claim(auth, id, min(5))).attempt_no).toBe(2);
    await releaseTask(t.db, auth, { command_key: key(), task_id: id, attempt_no: 2 }, min(6));
    await t.db
      .updateTable('task')
      .set({ status: 'offered', assignee_principal_id: auth.agent.principalId })
      .where('id', '=', id)
      .execute();
    const gen = await t.db
      .selectFrom('room')
      .select('control_generation')
      .where('id', '=', r.roomId)
      .executeTakeFirstOrThrow();
    await assignTaskCommand(t.db, r.person.actor, id, {
      commandKey: key(),
      controlGeneration: gen.control_generation,
      assigneeId: r.assignee.principalId,
    });
    expect((await taskRow(id)).assignee_principal_id).toBe(r.assignee.principalId);
  });

  it('release_task stores its reason on the attempt.ended event', async () => {
    const auth = await patFor();
    const id = await newTask();
    await claim(auth, id);
    await releaseTask(
      t.db,
      auth,
      { command_key: key(), task_id: id, attempt_no: 1, reason: 'Needs a database I lack' },
      min(1),
    );
    const [ended] = await events(id, 'attempt.ended');
    expect(ended?.payload).toMatchObject({
      outcome: 'released',
      reason: 'Needs a database I lack',
    });
  });

  it('ruling 7: a renew adds no chat message', async () => {
    const auth = await patFor();
    const id = await newTask();
    await claim(auth, id);
    const before = await listMessages(t.db, r.person.actor, r.roomId);
    await renewLease(t.db, auth, { command_key: key(), task_id: id, attempt_no: 1 }, min(2));
    expect(await events(id, 'attempt.lease_renewed')).toHaveLength(1);
    expect(await listMessages(t.db, r.person.actor, r.roomId)).toEqual(before);
  });

  it('ruling 4: an owner or lead who is not the controller cannot claim from unassigned', async () => {
    const auth = await patFor();
    const id = await newTask();
    await t.db
      .updateTable('task')
      .set({ controller_principal_id: r.assignee.principalId })
      .where('id', '=', id)
      .execute();
    expect(await code(claim(auth, id))).toBe('forbidden');
    await t.db
      .updateTable('task')
      .set({ controller_principal_id: null })
      .where('id', '=', id)
      .execute();
    expect(await code(claim(auth, id))).toBe('ok');
  });
});
