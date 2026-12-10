import { createTestDb, type TestDb } from '@koinos/db/testing';
import { personWithPat, taskRoom, type TaskRoom } from '@koinos/testkit';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  acceptTaskCommand,
  assignTaskCommand,
  createTaskCommand,
  declineTaskCommand,
} from './commands.js';
import { getTask } from './read.js';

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
const code = (p: Promise<unknown>) =>
  p.then(
    () => 'ok',
    (e: { code?: string }) => e.code ?? 'error',
  );

async function offeredToAgent(agentId: string): Promise<string> {
  const room = await t.db
    .selectFrom('room')
    .select('control_generation')
    .where('id', '=', r.roomId)
    .executeTakeFirstOrThrow();
  const created = await createTaskCommand(t.db, r.person.actor, r.roomId, {
    commandKey: key(),
    controlGeneration: room.control_generation,
    kind: 'work',
    title: 'Fix the form',
    brief: 'Fix it',
    expectedResult: 'A fixed form',
    completionRequires: ['work'],
    dependsOn: [],
  });
  await assignTaskCommand(t.db, r.person.actor, created.body.id, {
    commandKey: key(),
    controlGeneration: room.control_generation,
    assigneeId: agentId,
  });
  return created.body.id;
}

describe('S11c decline for the agent', () => {
  it('the person an offered external agent acts for declines it as the agent; the task returns to Assign', async () => {
    const pat = await personWithPat(t.db, { person: r.assignee });
    await t.db
      .insertInto('room_member')
      .values({
        workspace_id: r.workspaceId,
        room_id: r.roomId,
        principal_id: pat.agentId,
        access: 'direct',
        added_by: r.person.principalId,
      })
      .execute();
    const id = await offeredToAgent(pat.agentId);
    const offer = await t.db
      .selectFrom('notification')
      .select(['priority', 'principal_id'])
      .where('kind', '=', 'task.offered')
      .where('principal_id', '=', r.assignee.principalId)
      .execute();
    expect(offer.some((n) => n.priority === 2)).toBe(true);

    // The viewer field comes from the same rule the command uses.
    expect((await getTask(t.db, r.assignee.actor, id)).viewerCan.declineForAgent).toBe(true);
    expect((await getTask(t.db, r.person.actor, id)).viewerCan.declineForAgent).toBe(false);
    expect((await getTask(t.db, r.reviewer.actor, id)).viewerCan.declineForAgent).toBe(false);

    // Only the agent's person may decline, and accepting for the agent is not possible.
    expect(await code(declineTaskCommand(t.db, r.reviewer.actor, id, { commandKey: key() }))).toBe(
      'forbidden',
    );
    expect(await code(acceptTaskCommand(t.db, r.assignee.actor, id, { commandKey: key() }))).toBe(
      'forbidden',
    );

    const out = await declineTaskCommand(t.db, r.assignee.actor, id, { commandKey: key() });
    expect(out.body.status).toBe('unassigned');
    expect(out.body.assignee).toBeNull();
    const ev = await t.db
      .selectFrom('event')
      .select(['actor_principal_id', 'real_principal_id', 'payload'])
      .where('subject_id', '=', id)
      .where('kind', '=', 'task.status_changed')
      .orderBy('seq', 'desc')
      .executeTakeFirstOrThrow();
    // INV-01: the verified person is the actor; the agent is only named as who it was done for.
    expect(ev.actor_principal_id).toBe(r.assignee.principalId);
    expect(ev.real_principal_id).toBe(r.assignee.principalId);
    expect(ev.payload).toMatchObject({ onBehalfOf: pat.agentId });
    // The owner is told (P1) and can assign again.
    const told = await t.db
      .selectFrom('notification')
      .select('priority')
      .where('kind', '=', 'task.declined')
      .where('principal_id', '=', r.person.principalId)
      .execute();
    expect(told.some((n) => n.priority === 1)).toBe(true);
    expect((await getTask(t.db, r.person.actor, id)).viewerCan.assign).toBe(true);
    // Once declined there is nothing left to decline.
    expect((await getTask(t.db, r.assignee.actor, id)).viewerCan.declineForAgent).toBe(false);
  });
});
