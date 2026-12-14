import { createTestDb, type TestDb } from '@koinos/db/testing';
import { roomWithMaster, taskRoom, type RoomWithMaster } from '@koinos/testkit';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { postMessageCommand } from '../chat/messages.js';
import { bridgeGet, CONTEXT_PAGE_CHARS } from '../runs/bridge.js';
import { claimRun } from '../runs/claim.js';
import { authenticateRunToken } from '../runs/token.js';
import { createTaskCommand } from '../tasks/commands.js';

// 08 §2: tasks of the audience room reach reply runs; related tasks reach attempt runs; `get task:<id>`.
let t: TestDb;
beforeAll(async () => {
  t = await createTestDb();
});
afterAll(async () => {
  await t.destroy();
});

const key = (): string => `01900000-0000-7000-8000-${crypto.randomUUID().slice(-12)}`;

async function insertTask(
  f: RoomWithMaster,
  over: {
    kind?: string;
    title: string;
    status?: string;
    result?: object | null;
    parent?: string;
    outputRoomId?: string;
    roomId?: string;
    workspaceId?: string;
  },
): Promise<string> {
  const room = over.roomId ?? f.roomId;
  // An `ask` task points at the task that asked it (never `parent_task_id`).
  const askedFrom =
    over.kind === 'ask'
      ? (over.parent ?? (await insertTask(f, { title: 'Asking task', status: 'cancelled' })))
      : undefined;
  const row = await t.db
    .insertInto('task')
    .values({
      workspace_id: over.workspaceId ?? f.workspaceId,
      room_id: room,
      requested_in_room_id: room,
      output_room_id: over.outputRoomId ?? room,
      kind: over.kind ?? 'work',
      title: over.title,
      brief: `Brief of ${over.title}`,
      expected_result: 'something',
      created_by: f.person.principalId,
      owner_principal_id: f.person.principalId,
      status: over.status ?? 'done',
      outcome: 'pass',
      ...(over.result === null
        ? {}
        : { result: JSON.stringify(over.result ?? { summary: `Summary of ${over.title}` }) }),
      ...(over.parent && !askedFrom ? { parent_task_id: over.parent } : {}),
      ...(askedFrom ? { asked_from_task_id: askedFrom } : {}),
    } as never)
    .returning('id')
    .executeTakeFirstOrThrow();
  return row.id;
}

/** A fresh reply run of the master (earlier live runs are ended so this one starts at once). */
async function replyRun(f: RoomWithMaster) {
  await t.db
    .updateTable('run')
    .set({ state: 'completed', token_revoked_at: new Date(), ended_at: new Date() })
    .where('room_id', '=', f.roomId)
    .where('state', 'in', ['starting', 'running'])
    .execute();
  await t.db
    .updateTable('reply_request')
    .set({ state: 'answered' })
    .where('room_id', '=', f.roomId)
    .where('state', '=', 'running')
    .execute();
  const out = await postMessageCommand(t.db, f.person.actor, f.roomId, {
    commandKey: key(),
    body: 'summarise the plan',
    addressedIds: [f.masterAgentId],
  });
  const run = await t.db
    .selectFrom('run')
    .select('id')
    .where('reply_request_id', '=', out.body.replyRequests[0]?.id ?? '')
    .executeTakeFirstOrThrow();
  const claimed = await claimRun(t.db, run.id);
  if (claimed.status !== 'claimed') throw new Error(claimed.status);
  const auth = await authenticateRunToken(t.db, claimed.token);
  if (!auth) throw new Error('auth');
  const manifest = await t.db
    .selectFrom('manifest')
    .select('sources')
    .where('run_id', '=', claimed.runId)
    .executeTakeFirstOrThrow();
  return {
    context: claimed.context,
    auth,
    sources: manifest.sources as unknown as { kind: string; id: string; reason: string }[],
  };
}

const taskSources = (r: { sources: { kind: string; id: string }[] }): string[] =>
  r.sources.filter((s) => s.kind === 'task').map((s) => s.id);

describe('reply run: tasks in this room', () => {
  it('a done task is in the next reply run context and manifest; ask tasks and other rooms never are', async () => {
    const f = await roomWithMaster(t.db);
    const other = await roomWithMaster(t.db, { workspaceId: f.workspaceId, name: 'Elsewhere' });
    const done = await insertTask(f, { title: 'Plan the launch' });
    const ask = await insertTask(f, { kind: 'ask', title: 'Secret ask question' });
    const foreign = await insertTask(other, { title: 'Other room work' });
    const toOther = await insertTask(f, { title: 'Outputs elsewhere', outputRoomId: other.roomId });
    const r = await replyRun(f);
    expect(r.context).toContain('## Tasks in this room');
    expect(r.context).toContain('Summary of Plan the launch');
    expect(r.context).toContain('status done');
    expect(taskSources(r)).toContain(done);
    expect(r.sources.find((s) => s.id === done)?.reason).toBe('room-tasks');
    for (const id of [ask, foreign, toOther]) expect(taskSources(r)).not.toContain(id);
    for (const text of ['Secret ask question', 'Other room work', 'Outputs elsewhere']) {
      expect(r.context).not.toContain(text);
    }
  });

  it('keeps only the 10 most recently changed tasks', async () => {
    const f = await roomWithMaster(t.db);
    const ids: string[] = [];
    for (let i = 0; i < 12; i++) ids.push(await insertTask(f, { title: `Task number ${i}` }));
    await t.db
      .updateTable('task')
      .set({ updated_at: new Date('2020-01-01') })
      .where('id', 'in', [ids[0] ?? '', ids[1] ?? ''])
      .execute();
    const r = await replyRun(f);
    expect(taskSources(r)).toHaveLength(10);
    expect(taskSources(r)).not.toContain(ids[0]);
    expect(taskSources(r)).not.toContain(ids[1]);
  });

  it('a long result is cut in the context and readable in full through get task:<id>', async () => {
    const f = await roomWithMaster(t.db);
    const long = 'Z'.repeat(CONTEXT_PAGE_CHARS + 500);
    const id = await insertTask(f, { title: 'Long one', result: { summary: long } });
    const r = await replyRun(f);
    expect(r.context).toContain(`ref "task:${id}"`);
    expect(r.context.split('Z'.repeat(700)).length).toBe(1);
    const first = await bridgeGet(t.db, r.auth, { ref: `task:${id}` });
    expect(first.kind).toBe('task');
    expect(first.markdown).toContain('Brief of Long one');
    expect(first.next_after).toBe(1);
    const second = await bridgeGet(t.db, r.auth, { ref: `task:${id}`, after: 1 });
    const zs = (first.markdown + second.markdown).match(/Z/g)?.length ?? 0;
    expect(zs).toBe(CONTEXT_PAGE_CHARS + 500);
    expect(second.next_after).toBeUndefined();
  });

  it('get: room:<id>/tasks lists the context tasks; anything else is not_found', async () => {
    const f = await roomWithMaster(t.db);
    const other = await roomWithMaster(t.db, { workspaceId: f.workspaceId, name: 'Elsewhere' });
    const otherWs = await roomWithMaster(t.db);
    const done = await insertTask(f, { title: 'Listed' });
    const ask = await insertTask(f, { kind: 'ask', title: 'Hidden ask' });
    const elsewhere = await insertTask(other, { title: 'Elsewhere task' });
    const foreignWs = await insertTask(otherWs, { title: 'Other workspace task' });
    const unlisted = await insertTask(f, { title: 'Made after the run started' });
    // Created after compile: not in the manifest.
    const r = await replyRun(f);
    const late = await insertTask(f, { title: 'Late' });
    const list = await bridgeGet(t.db, r.auth, { ref: `room:${f.roomId}/tasks` });
    expect(list.items?.map((i) => i.ref)).toContain(`task:${done}`);
    expect(list.items?.map((i) => i.ref)).not.toContain(`task:${ask}`);
    expect(list.items?.map((i) => i.ref)).not.toContain(`task:${late}`);
    expect((await bridgeGet(t.db, r.auth, { ref: `task:${done}` })).markdown).toContain('Listed');
    for (const id of [ask, elsewhere, foreignWs, late, crypto.randomUUID()]) {
      await expect(bridgeGet(t.db, r.auth, { ref: `task:${id}` })).rejects.toMatchObject({
        code: 'not_found',
      });
    }
    await expect(
      bridgeGet(t.db, r.auth, { ref: `room:${other.roomId}/tasks` }),
    ).rejects.toMatchObject({ code: 'not_found' });
    expect(unlisted).toBeTruthy();
  });
});

describe('attempt run: parent, dependencies and children', () => {
  it('a parent woken by a finished child sees the child result; a child sees its parent brief', async () => {
    const r = await taskRoom(t.db);
    const room = await t.db
      .selectFrom('room')
      .select('control_generation')
      .where('id', '=', r.roomId)
      .executeTakeFirstOrThrow();
    const created = await createTaskCommand(t.db, r.person.actor, r.roomId, {
      commandKey: key(),
      controlGeneration: room.control_generation,
      kind: 'work',
      title: 'Parent work',
      brief: 'Parent brief text',
      expectedResult: 'e',
      completionRequires: ['work'],
      dependsOn: [],
      assigneeId: r.devAgentId,
    });
    const parentId = created.body.id;
    const childId = await insertTask(r, {
      title: 'Helper job',
      parent: parentId,
      result: { summary: 'child finished with 42' },
    });
    const ask = await insertTask(r, { kind: 'ask', title: 'Ask child', parent: parentId });
    // INV-05: a child whose output room is private and unreadable to the audience.
    const priv = await roomWithMaster(t.db, {
      workspaceId: r.workspaceId,
      name: 'Backend',
      private: true,
    });
    const secret = await insertTask(r, {
      title: 'Secret child plan',
      parent: parentId,
      outputRoomId: priv.roomId,
      result: { summary: 'secret result 7' },
    });
    const run = await t.db
      .selectFrom('run')
      .select('id')
      .where('task_id', '=', parentId)
      .executeTakeFirstOrThrow();
    const claimed = await claimRun(t.db, run.id);
    if (claimed.status !== 'claimed') throw new Error(claimed.status);
    expect(claimed.context).toContain('child finished with 42');
    expect(claimed.context).toContain('Child task.');
    expect(claimed.context).not.toContain('Ask child');
    expect(claimed.context).toContain('Parent brief text');
    const manifest = await t.db
      .selectFrom('manifest')
      .select('sources')
      .where('run_id', '=', claimed.runId)
      .executeTakeFirstOrThrow();
    const sources = manifest.sources as unknown as { kind: string; id: string }[];
    expect(sources.some((s) => s.kind === 'task' && s.id === childId)).toBe(true);
    expect(sources.some((s) => s.id === ask)).toBe(false);
    expect(sources.some((s) => s.id === secret)).toBe(false);
    expect(claimed.context).not.toContain('Secret child plan');
    expect(claimed.context).not.toContain('secret result 7');
    const auth = await authenticateRunToken(t.db, claimed.token);
    if (!auth) throw new Error('auth');
    expect((await bridgeGet(t.db, auth, { ref: `task:${childId}` })).markdown).toContain(
      'child finished with 42',
    );
    await expect(bridgeGet(t.db, auth, { ref: `task:${secret}` })).rejects.toMatchObject({
      code: 'not_found',
    });
    await expect(bridgeGet(t.db, auth, { ref: `task:${ask}` })).rejects.toMatchObject({
      code: 'not_found',
    });
  });
});
