import { TaskDto, TaskSummaryDto } from '@koinos/contracts';
import { roomWithMaster, taskRoom, type TaskRoom } from '@koinos/testkit';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { api, commandKey, errorCode, sessionFor, startApp, type TestApp } from './helpers.js';

let s: TestApp;
let r: TaskRoom;
let other: Awaited<ReturnType<typeof roomWithMaster>>;
const sess: Record<string, string> = {};

beforeAll(async () => {
  s = await startApp();
  r = await taskRoom(s.t.db);
  other = await roomWithMaster(s.t.db);
  sess.lead = await sessionFor(s.t, r.person);
  sess.assignee = await sessionFor(s.t, r.assignee);
  sess.reviewer = await sessionFor(s.t, r.reviewer);
  sess.askOnly = await sessionFor(s.t, r.askOnly);
  sess.stranger = await sessionFor(s.t, r.stranger);
  sess.other = await sessionFor(s.t, other.person);
});
afterAll(async () => {
  await s.close();
});

const roomGen = async (roomId = r.roomId): Promise<number> =>
  (
    await s.t.db
      .selectFrom('room')
      .select('control_generation')
      .where('id', '=', roomId)
      .executeTakeFirstOrThrow()
  ).control_generation;

async function create(over: Record<string, unknown> = {}, who = 'lead') {
  return api(s.app, 'POST', `/rooms/${r.roomId}/tasks`, {
    session: sess[who]!,
    body: {
      commandKey: commandKey(),
      controlGeneration: await roomGen(),
      kind: 'work',
      title: 'Build the form',
      brief: 'Build the checkout form',
      expectedResult: 'A working form',
      ...over,
    },
  });
}
const task = (res: { body: unknown }) => TaskDto.parse(res.body);

async function assign(t: TaskDto, assigneeId: string, who = 'lead', gen = t.controlGeneration) {
  return api(s.app, 'POST', `/tasks/${t.id}/assign`, {
    session: sess[who]!,
    body: { commandKey: commandKey(), controlGeneration: gen, assigneeId },
  });
}

const p1s = (principalId: string, kind?: string) => {
  let q = s.t.db
    .selectFrom('notification')
    .selectAll()
    .where('principal_id', '=', principalId)
    .where('priority', '=', 1);
  if (kind) q = q.where('kind', '=', kind);
  return q.execute();
};

describe('create and assign (DoD 1)', () => {
  it('create without an assignee is unassigned; the board lists it', async () => {
    const res = await create();
    expect(res.status).toBe(201);
    const t = task(res);
    expect(t).toMatchObject({
      status: 'unassigned',
      depth: 0,
      owner: { id: r.person.principalId },
    });
    const board = await api(s.app, 'GET', `/rooms/${r.roomId}/tasks`, { session: sess.lead! });
    const ids = z
      .object({ items: z.array(TaskSummaryDto) })
      .parse(board.body)
      .items.map((x) => x.id);
    expect(ids).toContain(t.id);
  });

  it('D05 assigning to an agent that does not accept the kind: unassigned, P1 to owner, reason kept', async () => {
    const t = task(await create());
    const res = await assign(t, r.qaAgentId);
    expect(res.status).toBe(200);
    const after = task(res);
    expect(after.status).toBe('unassigned');
    expect(after.assignee).toBeNull();
    expect(after.queuedFor).toMatchObject({ kind: 'work', agent: { id: r.qaAgentId } });
    const events = await s.t.db
      .selectFrom('event')
      .select('payload')
      .where('subject_id', '=', t.id)
      .where('kind', '=', 'task.status_changed')
      .orderBy('seq', 'desc')
      .execute();
    expect(events[0]?.payload).toMatchObject({ reason: 'unsuitable', to: 'unassigned' });
    expect((await p1s(r.person.principalId, 'task.unsuitable')).length).toBeGreaterThanOrEqual(1);
    const runs = await s.t.db.selectFrom('run').select('id').where('task_id', '=', t.id).execute();
    expect(runs).toHaveLength(0);
  });

  it('assigning to a suitable agent: active, attempt 1 starting, one queued run and one run.start job', async () => {
    const t = task(await create());
    await assign(t, r.qaAgentId);
    const fresh = task(await api(s.app, 'GET', `/tasks/${t.id}`, { session: sess.lead! }));
    const res = await assign(fresh, r.devAgentId);
    const after = task(res);
    expect(after.status).toBe('active');
    expect(after.currentAttemptNo).toBe(1);
    expect(after.attempts).toMatchObject([
      { attemptNo: 1, state: 'starting', executorKind: 'internal' },
    ]);
    const runs = await s.t.db.selectFrom('run').selectAll().where('task_id', '=', t.id).execute();
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({
      state: 'queued',
      attempt_no: 1,
      audience_room_id: r.roomId,
      acting_for_principal_id: r.person.principalId,
      agent_principal_id: r.devAgentId,
    });
    const jobs = await s.t.db
      .selectFrom('job')
      .select('id')
      .where('dedupe_key', '=', `run.start:${runs[0]?.id}`)
      .execute();
    expect(jobs).toHaveLength(1);
  });

  it('a person assignee is offered (P2), accepts to active with no attempt, and a stranger cannot accept', async () => {
    const t = task(await create({ assigneeId: r.assignee.principalId }));
    expect(t.status).toBe('offered');
    const note = await s.t.db
      .selectFrom('notification')
      .select('priority')
      .where('principal_id', '=', r.assignee.principalId)
      .where('subject_id', '=', t.id)
      .executeTakeFirstOrThrow();
    expect(note.priority).toBe(2);
    const bad = await api(s.app, 'POST', `/tasks/${t.id}/accept`, {
      session: sess.reviewer!,
      body: { commandKey: commandKey() },
    });
    expect(bad.status).toBe(403);
    const ok = await api(s.app, 'POST', `/tasks/${t.id}/accept`, {
      session: sess.assignee!,
      body: { commandKey: commandKey() },
    });
    expect(ok.status).toBe(200);
    expect(task(ok)).toMatchObject({ status: 'active', currentAttemptNo: 0, attempts: [] });
    const again = await api(s.app, 'POST', `/tasks/${t.id}/accept`, {
      session: sess.assignee!,
      body: { commandKey: commandKey() },
    });
    expect(errorCode(again)).toBe('conflict');
  });

  it('an assignee who cannot read the room is validation_failed', async () => {
    const res = await create({ assigneeId: r.stranger.principalId });
    expect(res.status).toBe(400);
    expect(errorCode(res)).toBe('validation_failed');
  });

  it('reassign from offered is allowed; decline sends it back to unassigned', async () => {
    const t = task(await create({ assigneeId: r.assignee.principalId }));
    const re = await assign(t, r.reviewer.principalId);
    expect(task(re)).toMatchObject({ status: 'offered', assignee: { id: r.reviewer.principalId } });
    const dec = await api(s.app, 'POST', `/tasks/${t.id}/decline`, {
      session: sess.reviewer!,
      body: { commandKey: commandKey() },
    });
    expect(task(dec).status).toBe('unassigned');
  });
});

describe('INV-07 depth', () => {
  it('a child of a depth-2 task is 409 limit_exceeded with no task and exactly one P1, also on retry', async () => {
    const root = task(await create());
    const child = task(await create({ parentTaskId: root.id }));
    const grand = task(await create({ parentTaskId: child.id }));
    expect([root.depth, child.depth, grand.depth]).toEqual([0, 1, 2]);
    const before = await s.t.db
      .selectFrom('task')
      .select('id')
      .where('room_id', '=', r.roomId)
      .execute();
    const key = commandKey();
    const body = {
      commandKey: key,
      controlGeneration: await roomGen(),
      kind: 'work',
      title: 'Too deep',
      brief: 'b',
      expectedResult: 'e',
      parentTaskId: grand.id,
    };
    const first = await api(s.app, 'POST', `/rooms/${r.roomId}/tasks`, {
      session: sess.lead!,
      body,
    });
    expect(first.status).toBe(409);
    expect(errorCode(first)).toBe('limit_exceeded');
    const retry = await api(s.app, 'POST', `/rooms/${r.roomId}/tasks`, {
      session: sess.lead!,
      body,
    });
    expect(errorCode(retry)).toBe('limit_exceeded');
    const after = await s.t.db
      .selectFrom('task')
      .select('id')
      .where('room_id', '=', r.roomId)
      .execute();
    expect(after).toHaveLength(before.length);
    const escalations = await s.t.db
      .selectFrom('notification')
      .select('id')
      .where('principal_id', '=', r.person.principalId)
      .where('subject_id', '=', grand.id)
      .where('priority', '=', 1)
      .execute();
    expect(escalations).toHaveLength(1);
  });

  it('INV-07 an HTTP child inherits the parent grant intersected with the assignee grant', async () => {
    const root = task(await create());
    await s.t.db
      .updateTable('task')
      .set({ tool_grant: ['get', 'report', 'delegate'] })
      .where('id', '=', root.id)
      .execute();
    const child = task(await create({ parentTaskId: root.id, assigneeId: r.devAgentId }));
    const row = await s.t.db
      .selectFrom('task')
      .select('tool_grant')
      .where('id', '=', child.id)
      .executeTakeFirstOrThrow();
    expect(row.tool_grant?.sort()).toEqual(['delegate', 'get', 'report']);
    const qaChild = task(
      await create({ parentTaskId: root.id, kind: 'verify', assigneeId: r.qaAgentId }),
    );
    const qa = await s.t.db
      .selectFrom('task')
      .select('tool_grant')
      .where('id', '=', qaChild.id)
      .executeTakeFirstOrThrow();
    expect(qa.tool_grant?.sort()).toEqual(['get', 'report']);
  });
});

describe('guards', () => {
  it('INV-22 a stale controlGeneration is stale_generation on create, assign and patch; a non-controller is 403', async () => {
    const stale = await create({ controlGeneration: 99 });
    expect(errorCode(stale)).toBe('stale_generation');
    const t = task(await create());
    expect(errorCode(await assign(t, r.devAgentId, 'lead', 99))).toBe('stale_generation');
    const patch = await api(s.app, 'PATCH', `/tasks/${t.id}`, {
      session: sess.lead!,
      body: { commandKey: commandKey(), controlGeneration: 99, version: t.version, title: 'x' },
    });
    expect(errorCode(patch)).toBe('stale_generation');
    expect(errorCode(await assign(t, r.devAgentId, 'assignee'))).toBe('forbidden');
    expect(errorCode(await create({}, 'assignee'))).toBe('forbidden');
  });

  it('PATCH with a stale version is conflict; a good one bumps the version', async () => {
    const t = task(await create());
    const patch = (version: number) =>
      api(s.app, 'PATCH', `/tasks/${t.id}`, {
        session: sess.lead!,
        body: {
          commandKey: commandKey(),
          controlGeneration: t.controlGeneration,
          version,
          title: 'New',
        },
      });
    const ok = await patch(t.version);
    expect(task(ok)).toMatchObject({ title: 'New', version: t.version + 1 });
    expect(errorCode(await patch(t.version))).toBe('conflict');
  });

  it('cancel and fail are owner-only; fail only from active', async () => {
    const t = task(await create());
    const call = (name: string, who: string) =>
      api(s.app, 'POST', `/tasks/${t.id}/${name}`, {
        session: sess[who]!,
        body: { commandKey: commandKey() },
      });
    expect(errorCode(await call('cancel', 'assignee'))).toBe('forbidden');
    expect(errorCode(await call('fail', 'lead'))).toBe('conflict');
    expect(task(await call('cancel', 'lead')).status).toBe('cancelled');
    expect(errorCode(await call('cancel', 'lead'))).toBe('conflict');
  });

  it('a replayed create returns the same task once', async () => {
    const body = {
      commandKey: commandKey(),
      controlGeneration: await roomGen(),
      kind: 'work',
      title: 'Once',
      brief: 'b',
      expectedResult: 'e',
    };
    const a = await api(s.app, 'POST', `/rooms/${r.roomId}/tasks`, { session: sess.lead!, body });
    const b = await api(s.app, 'POST', `/rooms/${r.roomId}/tasks`, { session: sess.lead!, body });
    expect(task(a).id).toBe(task(b).id);
    const rows = await s.t.db.selectFrom('task').select('id').where('title', '=', 'Once').execute();
    expect(rows).toHaveLength(1);
  });
});

describe('visibility', () => {
  it('INV-04 an ask_only member gets 404 on the board and on the task', async () => {
    const t = task(await create());
    expect(
      (await api(s.app, 'GET', `/rooms/${r.roomId}/tasks`, { session: sess.askOnly! })).status,
    ).toBe(404);
    expect((await api(s.app, 'GET', `/tasks/${t.id}`, { session: sess.askOnly! })).status).toBe(
      404,
    );
  });

  it('INV-02 another workspace sees 404, identical to a random id, on every task route', async () => {
    const t = task(await create());
    const random = crypto.randomUUID();
    const calls = (id: string, roomId: string) =>
      [
        ['GET', `/rooms/${roomId}/tasks`, undefined],
        ['GET', `/tasks/${id}`, undefined],
        [
          'POST',
          `/rooms/${roomId}/tasks`,
          { controlGeneration: 0, kind: 'work', title: 't', brief: 'b', expectedResult: 'e' },
        ],
        ['PATCH', `/tasks/${id}`, { controlGeneration: 0, version: 0, title: 'x' }],
        ['POST', `/tasks/${id}/assign`, { controlGeneration: 0, assigneeId: random }],
        ['POST', `/tasks/${id}/accept`, {}],
        ['POST', `/tasks/${id}/decline`, {}],
        ['POST', `/tasks/${id}/cancel`, {}],
        ['POST', `/tasks/${id}/fail`, {}],
      ] as const;
    const run = async (id: string, roomId: string) => {
      const out: string[] = [];
      for (const [method, path, body] of calls(id, roomId)) {
        const res = await api(s.app, method, path, {
          session: sess.other!,
          ...(body
            ? { body: { commandKey: commandKey(), ...body } }
            : { body: { commandKey: commandKey() } }),
        });
        out.push(`${method} ${res.status} ${errorCode(res)}`);
      }
      return out;
    };
    const real = await run(t.id, r.roomId);
    const fake = await run(random, random);
    expect(real).toEqual(fake);
    expect(real.every((x) => x.includes(' 404 '))).toBe(true);
  });

  it('GET /home lists my open tasks only where readable', async () => {
    const t = task(await create({ title: 'Mine' }));
    const home = await api(s.app, 'GET', '/home', { session: sess.lead! });
    const mine = (home.body as { myTasks: { id: string }[] }).myTasks.map((x) => x.id);
    expect(mine).toContain(t.id);
    const strangerHome = await api(s.app, 'GET', '/home', { session: sess.stranger! });
    expect((strangerHome.body as { myTasks: unknown[] }).myTasks).toEqual([]);
  });
});
