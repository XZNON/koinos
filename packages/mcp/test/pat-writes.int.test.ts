import { createTaskCommand } from '@koinos/core';
import { personWithPat, taskRoom, type TaskRoom } from '@koinos/testkit';
import { createTestDb, startWebApp, type TestDb, type WebApp } from '@koinos/testkit/web-app';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { callTool, rpc } from './helpers.js';

let t: TestDb;
let web: WebApp;
let r: TaskRoom;
beforeAll(async () => {
  t = await createTestDb();
  web = await startWebApp(t);
  r = await taskRoom(t.db);
});
afterAll(async () => {
  await web.close();
  await t.destroy();
});

const key = (): string => `01900000-0000-7000-8000-${crypto.randomUUID().slice(-12)}`;
type Res = Awaited<ReturnType<typeof callTool>>;
const sc = (res: Res) => res.body.result?.structuredContent;
const code = (res: Res) => sc(res)?.error?.code;

const roomGeneration = async (): Promise<number> =>
  (
    await t.db
      .selectFrom('room')
      .select('control_generation')
      .where('id', '=', r.roomId)
      .executeTakeFirstOrThrow()
  ).control_generation;

async function claimedTask(token: string): Promise<{ taskId: string; attemptNo: number }> {
  const out = await createTaskCommand(t.db, r.person.actor, r.roomId, {
    commandKey: key(),
    controlGeneration: await roomGeneration(),
    kind: 'work',
    title: 'Fix it',
    brief: 'Fix the form',
    expectedResult: 'A fixed form',
    completionRequires: ['work'],
    dependsOn: [],
  });
  const claimed = await callTool(web.url, token, 'claim_task', {
    command_key: key(),
    task_id: out.body.id,
  });
  expect(code(claimed)).toBeUndefined();
  return { taskId: out.body.id, attemptNo: Number(sc(claimed)?.attempt_no) };
}

describe('INV-22 PAT save_draft', () => {
  it('writes as the agent under the person’s control; stale generation and a moved head are refused', async () => {
    const pat = await personWithPat(t.db, { person: r.person });
    const gen = await roomGeneration();
    const created = await callTool(web.url, pat.token, 'save_draft', {
      command_key: key(),
      room_id: r.roomId,
      control_generation: gen,
      title: 'Reply to the customer',
      base_rev_no: 0,
      body: 'Hello',
    });
    expect(code(created)).toBeUndefined();
    const artifactId = String(sc(created)?.artifact_id);
    const rev = await t.db
      .selectFrom('artifact_revision')
      .select(['author_principal_id', 'run_id'])
      .where('artifact_id', '=', artifactId)
      .executeTakeFirstOrThrow();
    expect(rev).toEqual({ author_principal_id: pat.agentId, run_id: null });

    const next = await callTool(web.url, pat.token, 'save_draft', {
      command_key: key(),
      artifact_id: artifactId,
      control_generation: gen,
      base_rev_no: 1,
      body: 'Hello again',
    });
    expect(sc(next)?.rev_no).toBe(2);
    const moved = await callTool(web.url, pat.token, 'save_draft', {
      command_key: key(),
      artifact_id: artifactId,
      control_generation: gen,
      base_rev_no: 1,
      body: 'Late',
    });
    expect(code(moved)).toBe('head_moved');
    const stale = await callTool(web.url, pat.token, 'save_draft', {
      command_key: key(),
      artifact_id: artifactId,
      control_generation: gen + 1,
      base_rev_no: 2,
      body: 'Stale',
    });
    expect(code(stale)).toBe('stale_generation');
  });

  it('a person who is not the room’s controller gets forbidden; a stranger gets not_found', async () => {
    const member = await personWithPat(t.db, { person: r.assignee });
    const gen = await roomGeneration();
    const base = {
      room_id: r.roomId,
      control_generation: gen,
      title: 'Nope',
      base_rev_no: 0,
      body: 'x',
    };
    expect(
      code(await callTool(web.url, member.token, 'save_draft', { command_key: key(), ...base })),
    ).toBe('forbidden');
    const stranger = await personWithPat(t.db, { person: r.stranger });
    expect(
      code(await callTool(web.url, stranger.token, 'save_draft', { command_key: key(), ...base })),
    ).toBe('not_found');
  });

  it('INV-01: a principal or workspace in the input is validation_failed', async () => {
    const pat = await personWithPat(t.db, { person: r.person });
    const res = await callTool(web.url, pat.token, 'save_draft', {
      command_key: key(),
      room_id: r.roomId,
      control_generation: 0,
      title: 'x',
      base_rev_no: 0,
      body: 'x',
      principal_id: r.assignee.principalId,
    });
    expect(code(res)).toBe('validation_failed');
  });
});

describe('INV-12 PAT propose_send', () => {
  it('only proposes: no approve or confirm tool exists, and the controller check applies', async () => {
    const pat = await personWithPat(t.db, { person: r.person });
    const tools = await rpc(web.url, pat.token, 'tools/list');
    const names = (tools.body.result?.tools ?? []).map((x) => x.name);
    expect(names).toEqual(expect.arrayContaining(['save_draft', 'propose_send', 'delegate']));
    expect(names.filter((n) => /approve|confirm/.test(n))).toEqual([]);
    for (const name of ['approve_send', 'confirm_send', 'approve']) {
      expect(code(await callTool(web.url, pat.token, name, { command_key: key() }))).toBe(
        'forbidden',
      );
    }
    const gen = await roomGeneration();
    const draft = await callTool(web.url, pat.token, 'save_draft', {
      command_key: key(),
      room_id: r.roomId,
      control_generation: gen,
      title: 'Comment',
      base_rev_no: 0,
      body: 'Hello',
    });
    const artifactId = String(sc(draft)?.artifact_id);
    const member = await personWithPat(t.db, { person: r.assignee });
    expect(
      code(
        await callTool(web.url, member.token, 'propose_send', {
          command_key: key(),
          artifact_id: artifactId,
          control_generation: gen,
          issue_key: 'CKO-1',
        }),
      ),
    ).toBe('forbidden');
    // The controller's agent reaches the connector check (none is registered here); nothing is approved.
    const proposed = await callTool(web.url, pat.token, 'propose_send', {
      command_key: key(),
      artifact_id: artifactId,
      control_generation: gen,
      issue_key: 'CKO-1',
    });
    expect(code(proposed)).toBe('connector_unavailable');
    const actions = await t.db
      .selectFrom('action')
      .select('state')
      .where('artifact_id', '=', artifactId)
      .execute();
    expect(actions).toEqual([]);
  });
});

describe('INV-07/INV-18 PAT delegate', () => {
  it('creates a child from the held task: the agent is the author, the grant is within the PAT tool set', async () => {
    const pat = await personWithPat(t.db, { person: r.person });
    const { taskId, attemptNo } = await claimedTask(pat.token);
    const out = await callTool(web.url, pat.token, 'delegate', {
      command_key: key(),
      task_id: taskId,
      attempt_no: attemptNo,
      title: 'Check the form',
      brief: 'Verify it',
      expected_result: 'A verdict',
      kind: 'verify',
      assignee_id: r.qaAgentId,
      tool_grant: ['get', 'reply', 'report', 'delegate'],
    });
    expect(code(out)).toBeUndefined();
    const child = await t.db
      .selectFrom('task')
      .selectAll()
      .where('id', '=', String(sc(out)?.task_id))
      .executeTakeFirstOrThrow();
    expect(child.created_by).toBe(pat.agentId);
    expect(child.parent_task_id).toBe(taskId);
    expect(child.depth).toBe(1);
    expect(child.owner_principal_id).toBe(r.person.principalId);
    // requested ∩ PAT tool set ∩ the assignee's grant: `report` is not in the PAT set, `delegate` not the assignee's.
    expect([...(child.tool_grant ?? [])].sort()).toEqual(['get', 'reply']);
  });

  it('is fenced on attempt_no and keeps the refused call as late evidence', async () => {
    const pat = await personWithPat(t.db, { person: r.person });
    const { taskId, attemptNo } = await claimedTask(pat.token);
    const released = await callTool(web.url, pat.token, 'release_task', {
      command_key: key(),
      task_id: taskId,
      attempt_no: attemptNo,
    });
    expect(code(released)).toBeUndefined();
    const out = await callTool(web.url, pat.token, 'delegate', {
      command_key: key(),
      task_id: taskId,
      attempt_no: attemptNo,
      title: 'Late',
      brief: 'b',
      expected_result: 'e',
      kind: 'verify',
      assignee_id: r.qaAgentId,
    });
    expect(code(out)).toBe('fenced');
    const children = await t.db
      .selectFrom('task')
      .select('id')
      .where('parent_task_id', '=', taskId)
      .execute();
    expect(children).toEqual([]);
    const late = await t.db
      .selectFrom('event')
      .select('id')
      .where('subject_id', '=', taskId)
      .where('kind', '=', 'attempt.late_result')
      .execute();
    expect(late).toHaveLength(1);
  });

  it('a task the person cannot read is not_found', async () => {
    const owner = await personWithPat(t.db, { person: r.person });
    const { taskId, attemptNo } = await claimedTask(owner.token);
    const stranger = await personWithPat(t.db, { person: r.stranger });
    const out = await callTool(web.url, stranger.token, 'delegate', {
      command_key: key(),
      task_id: taskId,
      attempt_no: attemptNo,
      title: 'x',
      brief: 'b',
      expected_result: 'e',
      kind: 'verify',
      assignee_id: r.qaAgentId,
    });
    expect(code(out)).toBe('not_found');
  });
});
