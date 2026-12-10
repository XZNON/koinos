import { TaskDto, TaskListDto } from '@koinos/contracts';
import { taskRoom, type TaskRoom } from '@koinos/testkit';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { api, commandKey, sessionFor, startApp, type TestApp } from './helpers.js';

// S5c: the viewer flags the UI relies on come from the server, never from a client-side guess.
let s: TestApp;
let r: TaskRoom;
const sess: Record<string, string> = {};

beforeAll(async () => {
  s = await startApp();
  r = await taskRoom(s.t.db);
  sess.lead = await sessionFor(s.t, r.person);
  sess.assignee = await sessionFor(s.t, r.assignee);
  sess.reviewer = await sessionFor(s.t, r.reviewer);
});
afterAll(async () => {
  await s.close();
});

const board = async (who: string) =>
  TaskListDto.parse(
    (await api(s.app, 'GET', `/rooms/${r.roomId}/tasks`, { session: sess[who]! })).body,
  );

describe('task viewer flags', () => {
  it('lists the board with the room generation and whether the viewer may create', async () => {
    const lead = await board('lead');
    expect(lead.canCreate).toBe(true);
    const assignee = await board('assignee');
    expect(assignee.canCreate).toBe(false);
    expect(assignee.controlGeneration).toBe(lead.controlGeneration);
  });

  it('gives each viewer only the actions its role and the task status allow', async () => {
    const created = TaskDto.parse(
      (
        await api(s.app, 'POST', `/rooms/${r.roomId}/tasks`, {
          session: sess.lead!,
          body: {
            commandKey: commandKey(),
            controlGeneration: (await board('lead')).controlGeneration,
            kind: 'work',
            title: 'Flags',
            brief: 'b',
            expectedResult: 'e',
            assigneeId: r.assignee.principalId,
          },
        })
      ).body,
    );
    const view = async (who: string) =>
      TaskDto.parse((await api(s.app, 'GET', `/tasks/${created.id}`, { session: sess[who]! })).body)
        .viewerCan;
    expect(created.status).toBe('offered');
    expect(await view('lead')).toMatchObject({
      manage: true,
      assign: true,
      respond: false,
      cancel: true,
      fail: false,
    });
    expect(await view('assignee')).toMatchObject({ manage: false, respond: true, report: false });
    // Once accepted the task is active: assign is no longer possible, fail now is.
    await api(s.app, 'POST', `/tasks/${created.id}/accept`, {
      session: sess.assignee!,
      body: { commandKey: commandKey() },
    });
    expect(await view('lead')).toMatchObject({
      manage: true,
      assign: false,
      cancel: true,
      fail: true,
    });
    expect(await view('assignee')).toMatchObject({ respond: false, report: true });
    expect(await view('reviewer')).toMatchObject({ manage: false, respond: false, review: false });
  });
});
