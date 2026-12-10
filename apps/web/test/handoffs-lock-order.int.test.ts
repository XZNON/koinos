import { HandoffDto, TaskDto } from '@koinos/contracts';
import { sql, withTx } from '@koinos/db';
import { taskRoom, type TaskRoom } from '@koinos/testkit';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { api, commandKey, sessionFor, startApp, type TestApp } from './helpers.js';

let s: TestApp;
let r: TaskRoom;
let lead: string;

beforeAll(async () => {
  s = await startApp();
  r = await taskRoom(s.t.db);
  lead = await sessionFor(s.t, r.person);
  // The lead administers the House, so the test can revoke a grant over HTTP.
  await s.t.db
    .insertInto('house_grant')
    .values({
      workspace_id: r.workspaceId,
      house_id: r.houseId,
      principal_id: r.person.principalId,
      level: 'full',
      is_admin: true,
    })
    .onConflict((oc) => oc.columns(['house_id', 'principal_id']).doUpdateSet({ is_admin: true }))
    .execute();
  await s.t.db
    .insertInto('house_grant')
    .values({
      workspace_id: r.workspaceId,
      house_id: r.houseId,
      principal_id: r.assignee.principalId,
      level: 'explicit',
      is_admin: false,
    })
    .onConflict((oc) => oc.columns(['house_id', 'principal_id']).doUpdateSet({ level: 'explicit' }))
    .execute();
});
afterAll(async () => {
  await s.close();
});

const post = (path: string, session: string, body: unknown) =>
  api(s.app, 'POST', path, { session, body });

/** Throws when no backend of this database waits on a lock within the timeout. */
async function waitBlocked(timeoutMs = 5000): Promise<void> {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    const res = await sql<{ n: string }>`
      SELECT count(*)::text AS n FROM pg_stat_activity
      WHERE datname = current_database() AND wait_event_type = 'Lock'`.execute(s.t.db);
    if (Number(res.rows[0]?.n ?? 0) > 0) return;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error('nothing is blocked on a lock');
}

/** A task with an open lease offer to the assignee, who is also the room's stored controller. */
async function openTaskLease(): Promise<{ taskId: string; handoffId: string }> {
  const roomGen = (
    await s.t.db
      .selectFrom('room')
      .select('control_generation')
      .where('id', '=', r.roomId)
      .executeTakeFirstOrThrow()
  ).control_generation;
  const created = await post(`/rooms/${r.roomId}/tasks`, lead, {
    commandKey: commandKey(),
    controlGeneration: roomGen,
    kind: 'work',
    title: 'T',
    brief: 'b',
    expectedResult: 'e',
  });
  const taskId = TaskDto.parse(created.body).id;
  const g = (
    await s.t.db
      .selectFrom('task')
      .select('control_generation')
      .where('id', '=', taskId)
      .executeTakeFirstOrThrow()
  ).control_generation;
  const offer = await post('/handoffs', lead, {
    commandKey: commandKey(),
    kind: 'lease',
    taskId,
    toPrincipalId: r.assignee.principalId,
    expectedGeneration: g,
  });
  expect(offer.status).toBe(201);
  // The assignee is the room's controller too, so the grant revoke has a room to lock first.
  await s.t.db
    .updateTable('room')
    .set({ controller_principal_id: r.assignee.principalId })
    .where('id', '=', r.roomId)
    .execute();
  await s.t.db
    .updateTable('room_member')
    .set({ roles: ['publisher'] })
    .where('room_id', '=', r.roomId)
    .where('principal_id', '=', r.assignee.principalId)
    .execute();
  return { taskId, handoffId: HandoffDto.parse(offer.body).id };
}

async function restore(): Promise<void> {
  await s.t.db
    .insertInto('room_member')
    .values({
      workspace_id: r.workspaceId,
      room_id: r.roomId,
      principal_id: r.assignee.principalId,
      access: 'direct',
      added_by: r.person.principalId,
    })
    .onConflict((oc) => oc.columns(['room_id', 'principal_id']).doNothing())
    .execute();
  await s.t.db
    .insertInto('house_grant')
    .values({
      workspace_id: r.workspaceId,
      house_id: r.houseId,
      principal_id: r.assignee.principalId,
      level: 'explicit',
      is_admin: false,
    })
    .onConflict((oc) => oc.columns(['house_id', 'principal_id']).doNothing())
    .execute();
}

/**
 * Transaction A holds the task row (as a lease accept or an attempt end would). The change under
 * test starts and must wait on the task before it touches anything: A then takes the room and the
 * member row without waiting (`NOWAIT`), so the change holds no room or member lock yet and cannot
 * deadlock. Under the old order the change locked or wrote those first and A would block or deadlock.
 */
async function interleave(taskId: string, change: () => Promise<{ status: number }>) {
  let b: Promise<{ status: number }> | undefined;
  await withTx(s.t.db, async (tx) => {
    await tx.selectFrom('task').select('id').where('id', '=', taskId).forUpdate().execute();
    b = change();
    await waitBlocked();
    await tx
      .selectFrom('room_member')
      .select('principal_id')
      .where('room_id', '=', r.roomId)
      .where('principal_id', '=', r.assignee.principalId)
      .forUpdate()
      .noWait()
      .execute();
    await tx
      .selectFrom('room')
      .select('id')
      .where('id', '=', r.roomId)
      .forUpdate()
      .noWait()
      .execute();
  });
  return b!;
}

describe('lock order task, room (Q7) on the paths that run access-loss hooks', () => {
  it('a grant revoke waits for the task first, then ends the lease offer', async () => {
    const { taskId, handoffId } = await openTaskLease();
    const res = await interleave(taskId, () =>
      api(s.app, 'DELETE', `/houses/${r.houseId}/grants/${r.assignee.principalId}`, {
        session: lead,
        body: { commandKey: commandKey() },
      }),
    );
    expect(res.status).toBe(204);
    const row = await s.t.db
      .selectFrom('handoff')
      .select('state')
      .where('id', '=', handoffId)
      .executeTakeFirstOrThrow();
    expect(row.state).toBe('cancelled');
    await restore();
  });

  it('a member role loss waits for the task first, then ends the lease offer', async () => {
    const { taskId, handoffId } = await openTaskLease();
    const res = await interleave(taskId, () =>
      api(s.app, 'PUT', `/rooms/${r.roomId}/members/${r.assignee.principalId}`, {
        session: lead,
        body: { commandKey: commandKey(), access: 'ask_only', roles: [] },
      }),
    );
    expect(res.status).toBe(200);
    const row = await s.t.db
      .selectFrom('handoff')
      .select('state')
      .where('id', '=', handoffId)
      .executeTakeFirstOrThrow();
    expect(row.state).toBe('cancelled');
  });
});
