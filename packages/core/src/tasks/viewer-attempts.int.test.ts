import { withTx } from '@koinos/db';
import { createTestDb, type TestDb } from '@koinos/db/testing';
import { memberWithHome, taskRoom, type TaskRoom } from '@koinos/testkit';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { viewerCanStopRun } from '../runs/stop.js';
import { claimRun } from '../runs/claim.js';
import { markRunReady } from '../runs/ready.js';
import { authenticateRunToken } from '../runs/token.js';
import { confirmAttemptStop } from './attempt-stop.js';
import { createTaskCommand } from './commands.js';
import { getTask } from './read.js';
import { bridgeRequestInput } from './request-input.js';
import { stopTaskCommand } from './stop-restart.js';

// S7d: the attempts panel's buttons come from the server's `viewerCan`, from the commands' own rules.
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

async function running() {
  const room = await t.db
    .selectFrom('room')
    .select('control_generation')
    .where('id', '=', r.roomId)
    .executeTakeFirstOrThrow();
  const out = await createTaskCommand(t.db, r.person.actor, r.roomId, {
    commandKey: key(),
    controlGeneration: room.control_generation,
    kind: 'work',
    title: 'Viewer flags',
    brief: 'b',
    expectedResult: 'e',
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
  await markRunReady(t.db, claimed.runId);
  const auth = await authenticateRunToken(t.db, claimed.token);
  if (!auth) throw new Error('no auth');
  return { taskId: out.body.id, runId: claimed.runId, auth };
}

const view = async (taskId: string, who: TaskRoom['person']) =>
  (await getTask(t.db, who.actor, taskId)).viewerCan;

describe('viewerCan stop, restart and answer', () => {
  it('stop is the controller on a running internal attempt, then gone while stopping; restart only after the confirmed stop', async () => {
    const a = await running();
    expect(await view(a.taskId, r.person)).toMatchObject({ stop: true, restart: false });
    expect(await view(a.taskId, r.assignee)).toMatchObject({ stop: false, restart: false });

    await stopTaskCommand(t.db, r.person.actor, a.taskId, { commandKey: key(), attemptNo: 1 });
    expect(await view(a.taskId, r.person)).toMatchObject({ stop: false, restart: false });

    await withTx(t.db, (tx) => confirmAttemptStop(tx, a.runId, { code: null, signal: 'SIGTERM' }));
    expect(await view(a.taskId, r.person)).toMatchObject({ stop: false, restart: true });
    // A person other than the controller never gets Restart.
    expect(await view(a.taskId, r.assignee)).toMatchObject({ restart: false });
  });

  it('answer is only the person the task waits for, and the DTO names them and the question', async () => {
    const a = await running();
    await bridgeRequestInput(
      t.db,
      a.auth,
      { person_id: r.assignee.principalId, question: 'Which postcode format?' },
      1,
    );
    expect(await view(a.taskId, r.assignee)).toMatchObject({ answer: true });
    expect(await view(a.taskId, r.person)).toMatchObject({ answer: false });
    const dto = await getTask(t.db, r.person.actor, a.taskId);
    expect(dto.waiting).toMatchObject({
      kind: 'input',
      onPerson: { id: r.assignee.principalId },
    });
    expect(dto.waiting?.question).toContain('Which postcode format?');
    expect(dto.waiting?.messageId).not.toBeNull();
  });

  it('the chip Stop flag is the server rule: the controller yes, an unrelated member no, a finished run no', async () => {
    const a = await running();
    expect(await viewerCanStopRun(t.db, r.person.actor, a.runId)).toBe(true);
    expect(await viewerCanStopRun(t.db, r.reviewer.actor, a.runId)).toBe(false);
    await stopTaskCommand(t.db, r.person.actor, a.taskId, { commandKey: key(), attemptNo: 1 });
    await withTx(t.db, (tx) => confirmAttemptStop(tx, a.runId, { code: null, signal: 'SIGTERM' }));
    expect(await viewerCanStopRun(t.db, r.person.actor, a.runId)).toBe(false);
  });

  it('INV-02/04: a missing, other-workspace or unreadable run is not_found, never {stop:false}', async () => {
    const a = await running();
    const elsewhere = await memberWithHome(t.db);
    const missing = '01900000-0000-7000-8000-00000000dead';
    for (const [actor, id] of [
      [r.person.actor, missing],
      [elsewhere.actor, a.runId],
      [r.stranger.actor, a.runId],
    ] as const) {
      await expect(viewerCanStopRun(t.db, actor, id)).rejects.toMatchObject({ code: 'not_found' });
    }
    // Visible but not allowed: false, not an error.
    expect(await viewerCanStopRun(t.db, r.reviewer.actor, a.runId)).toBe(false);
  });
});
