import { createTestDb, type TestDb } from '@koinos/db/testing';
import { taskRoom, type TaskRoom } from '@koinos/testkit';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTaskCommand } from '../tasks/commands.js';
import { claimRun } from './claim.js';

let t: TestDb;
let r: TaskRoom;
beforeAll(async () => {
  t = await createTestDb();
  r = await taskRoom(t.db);
});
afterAll(async () => {
  await t.destroy();
});

describe('task.stale (ruling 8 on #37)', () => {
  it('INV-25 a new attempt manifest that holds only approved heads clears task.stale, with an event', async () => {
    const room = await t.db
      .selectFrom('room')
      .select('control_generation')
      .where('id', '=', r.roomId)
      .executeTakeFirstOrThrow();
    const created = await createTaskCommand(t.db, r.person.actor, r.roomId, {
      commandKey: `01900000-0000-7000-8000-${crypto.randomUUID().slice(-12)}`,
      controlGeneration: room.control_generation,
      kind: 'work',
      title: 'Build',
      brief: 'Build the form',
      expectedResult: 'A form',
      completionRequires: ['work'],
      dependsOn: [],
      assigneeId: r.devAgentId,
    });
    const taskId = created.body.id;
    await t.db.updateTable('task').set({ stale: true }).where('id', '=', taskId).execute();
    const run = await t.db
      .selectFrom('run')
      .select('id')
      .where('task_id', '=', taskId)
      .executeTakeFirstOrThrow();
    expect((await claimRun(t.db, run.id)).status).toBe('claimed');
    const task = await t.db
      .selectFrom('task')
      .select('stale')
      .where('id', '=', taskId)
      .executeTakeFirstOrThrow();
    expect(task.stale).toBe(false);
    const events = await t.db
      .selectFrom('event')
      .select('payload')
      .where('subject_id', '=', taskId)
      .where('kind', '=', 'task.updated')
      .execute();
    expect(events.some((e) => (e.payload as { stale?: boolean }).stale === false)).toBe(true);
  });
});
