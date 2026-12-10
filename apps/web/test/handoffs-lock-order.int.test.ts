import { HandoffDto, TaskDto } from '@koinos/contracts';
import { taskRoom, type TaskRoom } from '@koinos/testkit';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { api, commandKey, sessionFor, startApp, type TestApp } from './helpers.js';

let s: TestApp;
let r: TaskRoom;
let lead: string;
let holder: string;

beforeAll(async () => {
  s = await startApp();
  r = await taskRoom(s.t.db);
  lead = await sessionFor(s.t, r.person);
  holder = await sessionFor(s.t, r.assignee);
});
afterAll(async () => {
  await s.close();
});

const post = (path: string, session: string, body: unknown) =>
  api(s.app, 'POST', path, { session, body });

describe('lock order task, room (Q7): member removal vs task-lease accept', () => {
  it('never deadlocks (no 40P01, no 500) and ends consistent', async () => {
    for (let i = 0; i < 15; i++) {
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
      const h = HandoffDto.parse(offer.body);
      const [accept, removal] = await Promise.all([
        post(`/handoffs/${h.id}/accept`, holder, {
          commandKey: commandKey(),
          expectedGeneration: g,
        }),
        api(s.app, 'DELETE', `/rooms/${r.roomId}/members/${r.assignee.principalId}`, {
          session: lead,
          body: { commandKey: commandKey() },
        }),
      ]);
      expect(accept.status).toBeLessThan(500);
      expect(removal.status).toBeLessThan(500);
      const state = (
        await s.t.db
          .selectFrom('handoff')
          .select('state')
          .where('id', '=', h.id)
          .executeTakeFirstOrThrow()
      ).state;
      // Removal ends the offer or the lease; accept either lost to it or was ended by it.
      expect(['cancelled', 'revoked']).toContain(state);
      await s.t.db
        .insertInto('room_member')
        .values({
          workspace_id: r.workspaceId,
          room_id: r.roomId,
          principal_id: r.assignee.principalId,
          access: 'direct',
          added_by: r.person.principalId,
        })
        .execute();
    }
  });
});
