import { HandoffDto, TaskDto } from '@koinos/contracts';
import { taskRoom, type TaskRoom } from '@koinos/testkit';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { api, commandKey, sessionFor, startApp, type TestApp } from './helpers.js';

let s: TestApp;
let r: TaskRoom;
const sess: Record<string, string> = {};

beforeAll(async () => {
  s = await startApp();
  r = await taskRoom(s.t.db);
  sess.lead = await sessionFor(s.t, r.person);
  sess.holder = await sessionFor(s.t, r.assignee);
});
afterAll(async () => {
  await s.close();
});

type Target = { roomId: string } | { taskId: string };

const generation = async (target: Target): Promise<number> => {
  const row =
    'taskId' in target
      ? await s.t.db
          .selectFrom('task')
          .select('control_generation')
          .where('id', '=', target.taskId)
          .executeTakeFirstOrThrow()
      : await s.t.db
          .selectFrom('room')
          .select('control_generation')
          .where('id', '=', target.roomId)
          .executeTakeFirstOrThrow();
  return row.control_generation;
};

const post = (path: string, who: string, body: unknown) =>
  api(s.app, 'POST', path, { session: sess[who]!, body });

async function lease(
  target: Target,
  to: string,
  accepter: string,
  offerer = 'lead',
): Promise<HandoffDto> {
  const g = await generation(target);
  const o = await post('/handoffs', offerer, {
    commandKey: commandKey(),
    kind: 'lease',
    ...target,
    toPrincipalId: to,
    expectedGeneration: g,
  });
  expect(o.status).toBe(201);
  const h = HandoffDto.parse(o.body);
  expect(
    (
      await post(`/handoffs/${h.id}/accept`, accepter, {
        commandKey: commandKey(),
        expectedGeneration: g,
      })
    ).status,
  ).toBe(200);
  return h;
}

interface Route {
  name: string;
  target: () => Promise<Target>;
  call: (who: string, generation: number) => Promise<{ status: number }>;
}

const roomTarget = (): Promise<Target> => Promise.resolve({ roomId: r.roomId });
const makeTask = async (): Promise<string> => {
  const res = await post(`/rooms/${r.roomId}/tasks`, 'lead', {
    commandKey: commandKey(),
    controlGeneration: await generation({ roomId: r.roomId }),
    kind: 'work',
    title: 'T',
    brief: 'b',
    expectedResult: 'e',
  });
  expect(res.status).toBe(201);
  return TaskDto.parse(res.body).id;
};

const routes: Route[] = [
  {
    name: 'POST /rooms/:id/tasks',
    target: roomTarget,
    call: (who, g) =>
      post(`/rooms/${r.roomId}/tasks`, who, {
        commandKey: commandKey(),
        controlGeneration: g,
        kind: 'work',
        title: 'T',
        brief: 'b',
        expectedResult: 'e',
      }),
  },
  {
    name: 'POST /rooms/:id/artifacts',
    target: roomTarget,
    call: (who, g) =>
      post(`/rooms/${r.roomId}/artifacts`, who, {
        commandKey: commandKey(),
        controlGeneration: g,
        title: 'D',
        body: 'v1',
      }),
  },
];

describe('INV-22 cross-lease matrix: room G routes', () => {
  for (const route of routes) {
    it(`${route.name}: lead 403 during the lease, holder stale 409, holder current 2xx, holder after return 403, lead with the lease generation 409`, async () => {
      const target = await route.target();
      const g0 = await generation(target);
      const h = await lease(target, r.assignee.principalId, 'holder');
      const g1 = await generation(target);
      expect(g1).toBe(g0 + 1);
      expect((await route.call('lead', g1)).status).toBe(403);
      expect((await route.call('holder', g0)).status).toBe(409);
      expect((await route.call('holder', g1)).status).toBeLessThan(300);
      expect(
        (await post(`/handoffs/${h.id}/return`, 'holder', { commandKey: commandKey() })).status,
      ).toBe(200);
      const g2 = await generation(target);
      expect((await route.call('holder', g2)).status).toBe(403);
      expect((await route.call('lead', g1)).status).toBe(409);
      expect((await route.call('lead', g2)).status).toBeLessThan(300);
    });
  }
});

// Task routes need the task owner or the room lead, and the task's controller (06). The task's owner
// is a member; the lead receives the lease, so the holder passes the owner-or-lead check.
describe('INV-22 cross-lease matrix: task G routes (a task lease)', () => {
  it('PATCH /tasks/:id and /assign: owner 403 during the lease, holder stale 409, holder current 2xx, back with the owner', async () => {
    const taskId = await makeTask();
    await s.t.db
      .updateTable('task')
      .set({ owner_principal_id: r.assignee.principalId })
      .where('id', '=', taskId)
      .execute();
    const target: Target = { taskId };
    const version = async (): Promise<number> =>
      (
        await s.t.db
          .selectFrom('task')
          .select('version')
          .where('id', '=', taskId)
          .executeTakeFirstOrThrow()
      ).version;
    const patch = async (who: string, g: number) =>
      api(s.app, 'PATCH', `/tasks/${taskId}`, {
        session: sess[who]!,
        body: {
          commandKey: commandKey(),
          controlGeneration: g,
          version: await version(),
          title: `T ${g}`,
        },
      });
    const assign = (who: string, g: number) =>
      post(`/tasks/${taskId}/assign`, who, {
        commandKey: commandKey(),
        controlGeneration: g,
        assigneeId: r.assignee.principalId,
      });
    const depTask = await makeTask();
    const dep = (who: string, g: number) =>
      post(`/tasks/${taskId}/dependencies`, who, {
        commandKey: commandKey(),
        controlGeneration: g,
        dependsOnTaskId: depTask,
      });
    const link = (who: string, g: number) =>
      post(`/tasks/${taskId}/jira-link`, who, {
        commandKey: commandKey(),
        controlGeneration: g,
        issueKey: 'CKO-1',
      });
    const g0 = await generation(target);
    const h = await lease(target, r.person.principalId, 'lead', 'holder');
    const g1 = await generation(target);
    expect(g1).toBe(g0 + 1);
    expect((await patch('holder', g1)).status).toBe(403);
    expect((await assign('holder', g1)).status).toBe(403);
    expect((await patch('lead', g0)).status).toBe(409);
    expect((await assign('lead', g0)).status).toBe(409);
    expect((await patch('lead', g1)).status).toBeLessThan(300);
    expect(
      (await post(`/handoffs/${h.id}/return`, 'lead', { commandKey: commandKey() })).status,
    ).toBe(200);
    const g2 = await generation(target);
    expect((await patch('lead', g2)).status).toBe(403);
    expect((await patch('holder', g1)).status).toBe(409);
    expect((await assign('holder', g1)).status).toBe(409);
    expect((await patch('holder', g2)).status).toBeLessThan(300);
    expect((await dep('lead', g2)).status).toBe(403);
    expect((await dep('holder', g1)).status).toBe(409);
    expect((await dep('holder', g2)).status).toBeLessThan(300);
    expect((await link('lead', g2)).status).toBe(403);
    expect((await link('holder', g1)).status).toBe(409);
    expect((await link('holder', g2)).status).toBeLessThan(300);
  });
});
