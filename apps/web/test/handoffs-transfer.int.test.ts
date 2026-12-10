import { HandoffDto, TaskDto } from '@koinos/contracts';
import { taskRoom, type TaskRoom } from '@koinos/testkit';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { api, commandKey, errorCode, sessionFor, startApp, type TestApp } from './helpers.js';

let s: TestApp;
let r: TaskRoom;
const sess: Record<string, string> = {};

beforeAll(async () => {
  s = await startApp();
  r = await taskRoom(s.t.db);
  for (const [k, m] of Object.entries({
    lead: r.person,
    recipient: r.assignee,
    reviewer: r.reviewer,
    stranger: r.stranger,
  })) {
    sess[k] = await sessionFor(s.t, m);
  }
});
afterAll(async () => {
  await s.close();
});

const post = (path: string, who: string, body: unknown) =>
  api(s.app, 'POST', path, { session: sess[who]!, body });

async function liveTask(): Promise<string> {
  const room = await s.t.db
    .selectFrom('room')
    .select('control_generation')
    .where('id', '=', r.roomId)
    .executeTakeFirstOrThrow();
  const res = await post(`/rooms/${r.roomId}/tasks`, 'lead', {
    commandKey: commandKey(),
    controlGeneration: room.control_generation,
    kind: 'work',
    title: 'T',
    brief: 'b',
    expectedResult: 'e',
    assigneeId: r.devAgentId,
  });
  return TaskDto.parse(res.body).id;
}

async function offerTransfer(taskId: string) {
  const res = await post('/handoffs', 'lead', {
    commandKey: commandKey(),
    kind: 'transfer',
    taskId,
    toPrincipalId: r.assignee.principalId,
    expectedGeneration: 0,
  });
  expect(res.status).toBe(201);
  return HandoffDto.parse(res.body);
}

describe('POST /handoffs/:id/accept for a transfer with a live attempt (06 actor matrix)', () => {
  it('404 for a person outside the handoff, 403 for the grantor, then 202 pending_checkpoint for the recipient', async () => {
    const taskId = await liveTask();
    const h = await offerTransfer(taskId);
    const body = { commandKey: commandKey(), expectedGeneration: 0 };
    expect((await post(`/handoffs/${h.id}/accept`, 'stranger', body)).status).toBe(404);
    expect((await post(`/handoffs/${h.id}/accept`, 'reviewer', body)).status).toBe(404);
    const grantor = await post(`/handoffs/${h.id}/accept`, 'lead', body);
    expect(grantor.status).toBe(403);
    expect(errorCode(grantor)).toBe('forbidden');
    const ok = await post(`/handoffs/${h.id}/accept`, 'recipient', body);
    expect(ok.status).toBe(202);
    const dto = HandoffDto.parse(ok.body);
    expect(dto.state).toBe('pending_checkpoint');
    expect(dto.waitingFor?.attempts).toEqual([{ taskId, attemptNo: 1, title: 'T' }]);
    // The same command key replays the stored 202 (INV-24).
    const again = await post(`/handoffs/${h.id}/accept`, 'recipient', body);
    expect(again.status).toBe(202);
    const read = await api(s.app, 'GET', `/handoffs/${h.id}`, { session: sess.recipient! });
    expect(HandoffDto.parse(read.body).state).toBe('pending_checkpoint');
    const task = await s.t.db
      .selectFrom('task')
      .select('owner_principal_id')
      .where('id', '=', taskId)
      .executeTakeFirstOrThrow();
    expect(task.owner_principal_id).toBe(r.person.principalId);
  });

  it('a stale expectedGeneration is 409 stale_generation', async () => {
    const taskId = await liveTask();
    const h = await offerTransfer(taskId);
    const res = await post(`/handoffs/${h.id}/accept`, 'recipient', {
      commandKey: commandKey(),
      expectedGeneration: 9,
    });
    expect(res.status).toBe(409);
    expect(errorCode(res)).toBe('stale_generation');
  });
});
