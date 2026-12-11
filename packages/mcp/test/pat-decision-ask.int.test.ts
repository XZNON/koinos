import { createTaskCommand } from '@koinos/core';
import { askRooms, personWithPat, type AskRooms } from '@koinos/testkit';
import { createTestDb, startWebApp, type TestDb, type WebApp } from '@koinos/testkit/web-app';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { callTool, rpc } from './helpers.js';

let t: TestDb;
let web: WebApp;
let r: AskRooms;
beforeAll(async () => {
  t = await createTestDb();
  web = await startWebApp(t);
  r = await askRooms(t.db);
});
afterAll(async () => {
  await web.close();
  await t.destroy();
});

const key = (): string => `01900000-0000-7000-8000-${crypto.randomUUID().slice(-12)}`;
type Res = Awaited<ReturnType<typeof callTool>>;
const sc = (res: Res) => res.body.result?.structuredContent;
const code = (res: Res) => sc(res)?.error?.code;

describe('PAT propose_decision (OQ 8)', () => {
  it('writes a proposed revision as the agent under the person’s access, and no PAT tool approves', async () => {
    const pat = await personWithPat(t.db, { person: r.proposer });
    const tools = await rpc(web.url, pat.token, 'tools/list');
    const names = (tools.body.result?.tools ?? []).map((x) => x.name);
    expect(names).toEqual(expect.arrayContaining(['propose_decision', 'ask']));
    expect(names.filter((n) => /approve|reject|decide/.test(n))).toEqual([]);

    const out = await callTool(web.url, pat.token, 'propose_decision', {
      command_key: key(),
      room_id: r.backendId,
      key: `pagination-${crypto.randomUUID().slice(0, 6)}`,
      value: 'cursor',
      expected_head_rev_no: 0,
    });
    expect(code(out)).toBeUndefined();
    expect(sc(out)).toMatchObject({ status: 'proposed', rev_no: 1 });
    const rev = await t.db
      .selectFrom('decision_revision')
      .select(['proposed_by', 'status', 'decided_by', 'decided_at'])
      .where('id', '=', String(sc(out)?.revision_id))
      .executeTakeFirstOrThrow();
    // INV-25: the agent proposed; nobody approved.
    expect(rev).toEqual({
      proposed_by: pat.agentId,
      status: 'proposed',
      decided_by: null,
      decided_at: null,
    });
    for (const name of ['approve_decision', 'decide']) {
      expect(code(await callTool(web.url, pat.token, name, { command_key: key() }))).toBe(
        'forbidden',
      );
    }
  });

  it('checks the person’s access: a room they cannot read is not_found; a stale head is head_moved', async () => {
    const stranger = await personWithPat(t.db, { person: r.askOnly });
    const hidden = await callTool(web.url, stranger.token, 'propose_decision', {
      command_key: key(),
      room_id: r.backendId,
      key: 'k',
      value: 'v',
      expected_head_rev_no: 0,
    });
    expect(['not_found', 'forbidden']).toContain(code(hidden));
    const pat = await personWithPat(t.db, { person: r.proposer });
    const moved = await callTool(web.url, pat.token, 'propose_decision', {
      command_key: key(),
      room_id: r.backendId,
      key: 'fresh-key',
      value: 'v',
      expected_head_rev_no: 5,
    });
    expect(code(moved)).toBe('head_moved');
  });
});

describe('PAT ask (OQ 8)', () => {
  async function held(token: string): Promise<{ taskId: string; attemptNo: number }> {
    const room = await t.db
      .selectFrom('room')
      .select('control_generation')
      .where('id', '=', r.frontendId)
      .executeTakeFirstOrThrow();
    const task = await createTaskCommand(t.db, r.lead.actor, r.frontendId, {
      commandKey: key(),
      controlGeneration: room.control_generation,
      kind: 'work',
      title: 'Wire the list',
      brief: 'b',
      expectedResult: 'e',
      completionRequires: ['work'],
      dependsOn: [],
    });
    const claimed = await callTool(web.url, token, 'claim_task', {
      command_key: key(),
      task_id: task.body.id,
    });
    expect(code(claimed)).toBeUndefined();
    return { taskId: task.body.id, attemptNo: Number(sc(claimed)?.attempt_no) };
  }

  it('asks another room from a held task: the ask task is created by the agent, once per command key', async () => {
    const pat = await personWithPat(t.db, { person: r.lead });
    const { taskId, attemptNo } = await held(pat.token);
    const args = {
      command_key: key(),
      task_id: taskId,
      attempt_no: attemptNo,
      room_id: r.backendId,
      question: 'Which pagination do you use?',
    };
    const first = await callTool(web.url, pat.token, 'ask', args);
    expect(code(first)).toBeUndefined();
    const again = await callTool(web.url, pat.token, 'ask', args);
    expect(sc(again)).toEqual(sc(first));
    const ask = await t.db
      .selectFrom('task')
      .select(['kind', 'created_by', 'room_id', 'asked_from_task_id'])
      .where('id', '=', String(sc(first)?.task_id))
      .executeTakeFirstOrThrow();
    expect(ask).toEqual({
      kind: 'ask',
      created_by: pat.agentId,
      room_id: r.backendId,
      asked_from_task_id: taskId,
    });
    const count = await t.db
      .selectFrom('task')
      .select('ask_count')
      .where('id', '=', taskId)
      .executeTakeFirstOrThrow();
    expect(count.ask_count).toBe(1);
  });

  it('is fenced once the lease has expired, and the refused call is kept as late evidence', async () => {
    const pat = await personWithPat(t.db, { person: r.lead });
    const { taskId, attemptNo } = await held(pat.token);
    await t.db
      .updateTable('attempt')
      .set({ lease_expires_at: new Date(Date.now() - 1000) })
      .where('task_id', '=', taskId)
      .where('attempt_no', '=', attemptNo)
      .execute();
    const late = await callTool(web.url, pat.token, 'ask', {
      command_key: key(),
      task_id: taskId,
      attempt_no: attemptNo,
      room_id: r.backendId,
      question: 'Is the lease still good?',
    });
    expect(code(late)).toBe('fenced');
    const evidence = await t.db
      .selectFrom('event')
      .select('id')
      .where('subject_id', '=', taskId)
      .where('kind', '=', 'attempt.late_result')
      .execute();
    expect(evidence).toHaveLength(1);
    const asks = await t.db
      .selectFrom('task')
      .select('id')
      .where('asked_from_task_id', '=', taskId)
      .execute();
    expect(asks).toEqual([]);
  });

  it('an attempt this agent does not hold is forbidden, and nothing is recorded (ruling 3)', async () => {
    const holder = await personWithPat(t.db, { person: r.lead });
    const other = await personWithPat(t.db, { person: r.lead });
    const { taskId, attemptNo } = await held(holder.token);
    const out = await callTool(web.url, other.token, 'ask', {
      command_key: key(),
      task_id: taskId,
      attempt_no: attemptNo,
      room_id: r.backendId,
      question: 'Not mine to ask.',
    });
    expect(code(out)).toBe('forbidden');
    const evidence = await t.db
      .selectFrom('event')
      .select('id')
      .where('subject_id', '=', taskId)
      .where('kind', '=', 'attempt.late_result')
      .execute();
    expect(evidence).toEqual([]);
    const asks = await t.db
      .selectFrom('task')
      .select('id')
      .where('asked_from_task_id', '=', taskId)
      .execute();
    expect(asks).toEqual([]);
  });

  it('is fenced after release and keeps the refused call as late evidence', async () => {
    const pat = await personWithPat(t.db, { person: r.lead });
    const { taskId, attemptNo } = await held(pat.token);
    expect(
      code(
        await callTool(web.url, pat.token, 'release_task', {
          command_key: key(),
          task_id: taskId,
          attempt_no: attemptNo,
        }),
      ),
    ).toBeUndefined();
    const late = await callTool(web.url, pat.token, 'ask', {
      command_key: key(),
      task_id: taskId,
      attempt_no: attemptNo,
      room_id: r.backendId,
      question: 'Too late?',
    });
    expect(code(late)).toBe('fenced');
    const evidence = await t.db
      .selectFrom('event')
      .select('id')
      .where('subject_id', '=', taskId)
      .where('kind', '=', 'attempt.late_result')
      .execute();
    expect(evidence).toHaveLength(1);
    const asks = await t.db
      .selectFrom('task')
      .select('id')
      .where('asked_from_task_id', '=', taskId)
      .execute();
    expect(asks).toEqual([]);
  });

  it('checks the person’s access to the asked room (INV-04): without room.ask it is not_found', async () => {
    const pat = await personWithPat(t.db, { person: r.lead });
    const { taskId, attemptNo } = await held(pat.token);
    await t.db
      .deleteFrom('room_member')
      .where('room_id', '=', r.backendId)
      .where('principal_id', '=', r.lead.principalId)
      .execute();
    const out = await callTool(web.url, pat.token, 'ask', {
      command_key: key(),
      task_id: taskId,
      attempt_no: attemptNo,
      room_id: r.backendId,
      question: 'May I?',
    });
    expect(code(out)).toBe('not_found');
  });
});
