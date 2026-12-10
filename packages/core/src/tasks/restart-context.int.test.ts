import { withTx } from '@koinos/db';
import { createTestDb, type TestDb } from '@koinos/db/testing';
import { taskRoom, type TaskRoom } from '@koinos/testkit';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { claimRun } from '../runs/claim.js';
import { markRunReady } from '../runs/ready.js';
import { confirmAttemptStop } from './attempt-stop.js';
import { createTaskCommand } from './commands.js';
import { restartTaskCommand, stopTaskCommand } from './stop-restart.js';

// 05 `recovering → restart` and 08 §2 section 4: the next attempt's compiled context carries the
// restart direction, the checkpoint and how attempt 1 ended.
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

describe('section 4 carries the checkpoint and the direction', () => {
  it('attempt 2 after a stop and a directed restart sees attempt 1 evidence and the direction', async () => {
    const room = await t.db
      .selectFrom('room')
      .select('control_generation')
      .where('id', '=', r.roomId)
      .executeTakeFirstOrThrow();
    const created = await createTaskCommand(t.db, r.person.actor, r.roomId, {
      commandKey: key(),
      controlGeneration: room.control_generation,
      kind: 'work',
      title: 'Directed',
      brief: 'b',
      expectedResult: 'e',
      completionRequires: ['work'],
      dependsOn: [],
      assigneeId: r.devAgentId,
    });
    const taskId = created.body.id;
    const first = await t.db
      .selectFrom('run')
      .select('id')
      .where('task_id', '=', taskId)
      .executeTakeFirstOrThrow();
    const claimed = await claimRun(t.db, first.id);
    if (claimed.status !== 'claimed') throw new Error(claimed.status);
    await markRunReady(t.db, claimed.runId);
    await t.db
      .updateTable('attempt')
      .set({
        checkpoint: JSON.stringify({
          completed_steps: ['read the brief'],
          next_step: 'verify the form',
          open_questions: [],
          evidence_refs: ['ref-1'],
        }),
      })
      .where('task_id', '=', taskId)
      .execute();
    await stopTaskCommand(t.db, r.person.actor, taskId, { commandKey: key(), attemptNo: 1 });
    await withTx(t.db, (tx) =>
      confirmAttemptStop(tx, claimed.runId, { code: null, signal: 'SIGTERM' }),
    );
    const task = await t.db
      .selectFrom('task')
      .select('control_generation')
      .where('id', '=', taskId)
      .executeTakeFirstOrThrow();
    await restartTaskCommand(t.db, r.person.actor, taskId, {
      commandKey: key(),
      controlGeneration: task.control_generation,
      direction: 'use the staging login',
    });
    const second = await t.db
      .selectFrom('run')
      .select('id')
      .where('task_id', '=', taskId)
      .where('attempt_no', '=', 2)
      .executeTakeFirstOrThrow();
    const again = await claimRun(t.db, second.id);
    if (again.status !== 'claimed') throw new Error(again.status);
    const { context } = await t.db
      .selectFrom('manifest')
      .select('context')
      .where('run_id', '=', again.runId)
      .executeTakeFirstOrThrow();
    expect(context).toContain('Direction: use the staging login');
    expect(context).toContain('Next: verify the form');
    expect(context).toContain('Evidence: ref-1');
    expect(context).toMatch(/Attempt 1 ended stopped \(evidence: exit:SIGTERM/);
  });
});
