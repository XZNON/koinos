import { createTaskCommand } from '@koinos/core';
import { createTestDb, type TestDb } from '@koinos/db/testing';
import { taskRoom, type TaskRoom } from '@koinos/testkit';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { handoffResumeHandler } from '../src/handlers/handoff-resume.js';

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

/** A task whose attempt 1 ended with `outcome` and which waits in `recovering` with no restart used. */
async function recovering(outcome: 'failed' | 'stopped'): Promise<string> {
  const room = await t.db
    .selectFrom('room')
    .select('control_generation')
    .where('id', '=', r.roomId)
    .executeTakeFirstOrThrow();
  const created = await createTaskCommand(t.db, r.person.actor, r.roomId, {
    commandKey: key(),
    controlGeneration: room.control_generation,
    kind: 'work',
    title: 'T',
    brief: 'b',
    expectedResult: 'e',
    completionRequires: ['work'],
    dependsOn: [],
    assigneeId: r.devAgentId,
  });
  const id = created.body.id;
  await t.db
    .updateTable('attempt')
    .set({ state: 'ended', outcome, ended_at: new Date() })
    .where('task_id', '=', id)
    .execute();
  await t.db
    .updateTable('task')
    .set({ status: 'recovering', restart_count: 0 })
    .where('id', '=', id)
    .execute();
  return id;
}

const run = (taskId: string) =>
  handoffResumeHandler({
    db: t.db,
    job: { payload: { taskId } } as never,
  });
const state = async (id: string) => ({
  task: await t.db.selectFrom('task').selectAll().where('id', '=', id).executeTakeFirstOrThrow(),
  attempts: await t.db
    .selectFrom('attempt')
    .select('attempt_no')
    .where('task_id', '=', id)
    .execute(),
});

describe('handoff.resume handler', () => {
  it('restarts a recovering task whose attempt failed exactly once; redelivery is a no-op', async () => {
    const id = await recovering('failed');
    await run(id);
    const first = await state(id);
    expect(first.task).toMatchObject({ status: 'active', restart_count: 1 });
    expect(first.attempts).toHaveLength(2);
    await run(id);
    const second = await state(id);
    expect(second.task.restart_count).toBe(1);
    expect(second.attempts).toHaveLength(2);
  });

  it('skips a task after a person stop, a task that is no longer recovering, and a bad payload', async () => {
    const stopped = await recovering('stopped');
    await run(stopped);
    expect(await state(stopped)).toMatchObject({
      task: { status: 'recovering', restart_count: 0 },
      attempts: [{ attempt_no: 1 }],
    });
    const moved = await recovering('failed');
    await t.db.updateTable('task').set({ status: 'cancelled' }).where('id', '=', moved).execute();
    await run(moved);
    expect((await state(moved)).attempts).toHaveLength(1);
    await handoffResumeHandler({ db: t.db, job: { payload: {} } as never });
  });
});
