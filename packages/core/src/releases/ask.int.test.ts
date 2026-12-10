import { withTx } from '@koinos/db';
import { createTestDb, type TestDb } from '@koinos/db/testing';
import { askRooms, waitUntilBlocked, type AskRooms } from '@koinos/testkit';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkNotificationOpen } from '../authz/ops/notifications.js';
import { createAttemptRun } from '../runs/create.js';
import { lockRoom } from '../sends/locks.js';
import { lockAsker } from './asker-wake.js';
import { lockTask } from '../tasks/guard.js';
import { approveRevisionCommand, proposeDecisionCommand } from '../decisions/index.js';
import { appendEvent } from '../feed/append.js';
import { postMessageCommand } from '../chat/messages.js';
import { bridgeGet } from '../runs/bridge.js';
import { claimRun } from '../runs/claim.js';
import { endRun } from '../runs/end.js';
import { authenticateRunToken, type RunAuth } from '../runs/token.js';
import { bridgeReport } from '../tasks/delegate.js';
import { createTaskCommand } from '../tasks/commands.js';
import { getTask } from '../tasks/read.js';
import { bridgeAsk, listPublications, rejectCommand, releaseCommand } from './index.js';

let t: TestDb;
let n = 0;
const key = (): string => `01900000-0000-7000-8000-${(++n + 9000).toString(16).padStart(12, '0')}`;
const ANSWER = 'Use cursor pagination; page size 50.';

beforeAll(async () => {
  t = await createTestDb();
});
afterAll(async () => {
  await t.destroy();
});

async function authOf(runId: string): Promise<RunAuth> {
  const c = await claimRun(t.db, runId);
  if (c.status !== 'claimed') throw new Error(c.status);
  const auth = await authenticateRunToken(t.db, c.token);
  if (!auth) throw new Error('no auth');
  return auth;
}

/** A live Frontend master reply run for Asha (the Frontend lead). */
async function replyRun(r: AskRooms) {
  await t.db
    .updateTable('run')
    .set({ state: 'completed', token_revoked_at: new Date(), ended_at: new Date() })
    .where('room_id', '=', r.frontendId)
    .where('state', 'in', ['starting', 'running'])
    .execute();
  await t.db
    .updateTable('reply_request')
    .set({ state: 'answered' })
    .where('room_id', '=', r.frontendId)
    .where('state', '=', 'running')
    .execute();
  const out = await postMessageCommand(t.db, r.lead.actor, r.frontendId, {
    commandKey: key(),
    body: 'what do we need from Backend?',
    addressedIds: [r.masterAgentId],
  });
  const request = out.body.replyRequests[0];
  const run = await t.db
    .selectFrom('run')
    .select('id')
    .where('reply_request_id', '=', request?.id ?? '')
    .executeTakeFirstOrThrow();
  return {
    runId: run.id,
    requestId: request?.id ?? '',
    messageId: out.body.message.id,
    auth: await authOf(run.id),
  };
}

/** A live Frontend attempt run (a work task assigned to the master). */
async function attemptRun(r: AskRooms) {
  await t.db
    .updateTable('agent_definition')
    .set({ accepts: ['work', 'ask'] })
    .where('principal_id', '=', r.masterAgentId)
    .execute();
  const task = (
    await createTaskCommand(t.db, r.lead.actor, r.frontendId, {
      commandKey: key(),
      controlGeneration: 0,
      kind: 'work',
      title: 'Build the form',
      brief: 'Build it',
      expectedResult: 'A form',
      completionRequires: ['work'],
      dependsOn: [],
      assigneeId: r.masterAgentId,
    })
  ).body;
  const run = await t.db
    .selectFrom('run')
    .select('id')
    .where('task_id', '=', task.id)
    .orderBy('created_at', 'desc')
    .executeTakeFirstOrThrow();
  return { taskId: task.id, runId: run.id, auth: await authOf(run.id) };
}

let calls = 0;
const ask = (auth: RunAuth, r: AskRooms, question = 'Which pagination do you use?') =>
  bridgeAsk(t.db, auth, { room_id: r.backendId, question }, ++calls + 100);

const asksOf = (askerKey: 'asked_from_task_id' | 'asked_from_reply_request_id', id: string) =>
  t.db.selectFrom('task').selectAll().where(askerKey, '=', id).where('kind', '=', 'ask').execute();

/** The Backend master answers an ask task: claim its run, then `report` with an answer. */
async function answer(askTaskId: string, text = ANSWER, cited: string[] = [], claimed?: RunAuth) {
  const run = await t.db
    .selectFrom('run')
    .select('id')
    .where('task_id', '=', askTaskId)
    .orderBy('created_at', 'desc')
    .executeTakeFirstOrThrow();
  const auth = claimed ?? (await authOf(run.id));
  const out = await bridgeReport(
    t.db,
    auth,
    { summary: 'Answered', answer: text, evidence_refs: [], cited_decision_revision_ids: cited },
    ++calls + 500,
  );
  return { runId: run.id, auth, publicationId: out.publication_id ?? '' };
}
const release = (r: AskRooms, id: string, body = ANSWER) =>
  releaseCommand(t.db, r.disclosureOwner.actor, id, { commandKey: key(), body });
const notifications = (kind: string) =>
  t.db.selectFrom('notification').selectAll().where('kind', '=', kind).execute();

describe('INV-04 an asking agent reads nothing of the answering room', () => {
  it('Frontend agent get on a Backend message → not_found; its ask to Backend succeeds', async () => {
    const r = await askRooms(t.db);
    const run = await replyRun(r);
    await expect(
      bridgeGet(t.db, run.auth, { ref: `message:${r.backendPrivateMessageId}` }),
    ).rejects.toMatchObject({ code: 'not_found' });
    const out = await ask(run.auth, r);
    expect(out.status).toBe('active');
    const [task] = await asksOf('asked_from_reply_request_id', run.requestId);
    expect(task).toMatchObject({
      id: out.task_id,
      kind: 'ask',
      room_id: r.backendId,
      output_room_id: r.backendId,
      requested_in_room_id: r.frontendId,
      created_by: r.masterAgentId,
      assignee_principal_id: r.backendMasterId,
      owner_principal_id: r.authority.principalId,
      parent_task_id: null,
      asked_from_task_id: null,
      depth: 0,
      tool_grant: ['get'],
      title: 'Which pagination do you use?',
      expected_result: 'An answer for release',
    });
  });

  it('an ask to a room the agent cannot ask, to an agent that does not accept ask, or for a person without access → not_found', async () => {
    const r = await askRooms(t.db);
    const run = await replyRun(r);
    const other = await askRooms(t.db);
    // Another workspace's room reads as a random ID.
    await expect(ask(run.auth, other)).rejects.toMatchObject({ code: 'not_found' });
    // An agent that is not the master and not an agent member.
    await expect(
      bridgeAsk(
        t.db,
        run.auth,
        { room_id: r.backendId, question: 'x', agent_id: r.masterAgentId },
        900,
      ),
    ).rejects.toMatchObject({ code: 'not_found' });
    // The master no longer accepts ask.
    await t.db
      .updateTable('agent_definition')
      .set({ accepts: [] })
      .where('principal_id', '=', r.backendMasterId)
      .execute();
    await expect(ask(run.auth, r)).rejects.toMatchObject({ code: 'not_found' });
    await t.db
      .updateTable('agent_definition')
      .set({ accepts: ['ask'] })
      .where('principal_id', '=', r.backendMasterId)
      .execute();
    // The person the agent acts for loses ask access to Backend.
    await t.db
      .deleteFrom('room_member')
      .where('room_id', '=', r.backendId)
      .where('principal_id', '=', r.lead.principalId)
      .execute();
    await expect(ask(run.auth, r)).rejects.toMatchObject({ code: 'not_found' });
    expect(await asksOf('asked_from_reply_request_id', run.requestId)).toHaveLength(0);
  });
});

describe('INV-05 a pending answer reaches nothing of the asking room', () => {
  it('after the Backend master reports: publication pending, Frontend feed, messages, notifications and incoming list hold nothing; the ask run acts for Backend', async () => {
    const r = await askRooms(t.db);
    const asker = await attemptRun(r);
    const out = await ask(asker.auth, r);
    const askRun = await t.db
      .selectFrom('run')
      .selectAll()
      .where('task_id', '=', out.task_id)
      .executeTakeFirstOrThrow();
    expect(askRun).toMatchObject({
      audience_room_id: r.backendId,
      room_id: r.backendId,
      acting_for_principal_id: r.authority.principalId,
      agent_principal_id: r.backendMasterId,
    });
    const auth = await authOf(askRun.id);
    expect([...auth.toolGrant].sort()).toEqual(['checkpoint', 'get', 'report']);
    const { publicationId } = await answer(out.task_id, ANSWER, [], auth);
    const pub = await t.db
      .selectFrom('publication')
      .selectAll()
      .where('id', '=', publicationId)
      .executeTakeFirstOrThrow();
    expect(pub).toMatchObject({
      state: 'pending',
      body: ANSWER,
      source_room_id: r.backendId,
      audience_room_id: r.frontendId,
      task_id: out.task_id,
    });
    const frontendEvents = await t.db
      .selectFrom('event')
      .select(['kind', 'payload', 'subject_id'])
      .where('room_id', '=', r.frontendId)
      .execute();
    for (const e of frontendEvents) {
      expect(JSON.stringify(e.payload)).not.toContain('pagination');
      expect([publicationId, out.task_id]).not.toContain(e.subject_id);
    }
    expect(
      await t.db
        .selectFrom('message')
        .select('id')
        .where('room_id', '=', r.frontendId)
        .where('body', 'like', '%cursor pagination%')
        .execute(),
    ).toEqual([]);
    expect(
      await t.db
        .selectFrom('message')
        .select('id')
        .where('publication_id', '=', publicationId)
        .execute(),
    ).toEqual([]);
    const aboutAnswer = await t.db
      .selectFrom('notification')
      .select(['room_id', 'principal_id'])
      .where('subject_id', 'in', [publicationId, out.task_id])
      .execute();
    expect(aboutAnswer.length).toBeGreaterThan(0);
    for (const row of aboutAnswer) expect(row.room_id).toBe(r.backendId);
    expect(await listPublications(t.db, r.lead.actor, r.frontendId, 'incoming')).toEqual([]);
    // The asker still waits (it is not told), and Asha gained no Backend read.
    await endRun(t.db, { runId: asker.runId, outcome: 'completed' });
    const waiting = await getTask(t.db, r.lead.actor, asker.taskId);
    expect(waiting.status).toBe('waiting');
    expect(waiting.openAsks).toEqual([
      { roomId: r.backendId, roomName: 'Backend', state: 'waiting' },
    ]);
    await expect(
      bridgeGet(t.db, asker.auth, { ref: `message:${r.backendPrivateMessageId}` }),
    ).rejects.toMatchObject({ code: 'not_found' });
  });

  it('an answer that cites only a house-scope decision, declared and via the run manifest, is stored with that citation and still waits as pending', async () => {
    const r = await askRooms(t.db);
    const rev = (
      await proposeDecisionCommand(t.db, r.proposer.actor, r.backendId, {
        commandKey: key(),
        key: 'page-size',
        value: '50 per page',
        rationale: '',
        releaseScope: 'house',
        sourceMessageIds: [],
        expectedHeadRevNo: 0,
      })
    ).body;
    await approveRevisionCommand(t.db, r.authority.actor, rev.id, {
      commandKey: key(),
      expectedHeadRevNo: 0,
    });
    const asker = await attemptRun(r);
    const out = await ask(asker.auth, r);
    const run = await t.db
      .selectFrom('run')
      .select('id')
      .where('task_id', '=', out.task_id)
      .executeTakeFirstOrThrow();
    const auth = await authOf(run.id);
    const manifest = await t.db
      .selectFrom('manifest')
      .select('decision_revision_ids')
      .where('run_id', '=', run.id)
      .executeTakeFirstOrThrow();
    expect(manifest.decision_revision_ids).toContain(rev.id);
    const { publicationId } = await answer(
      out.task_id,
      'Per the house rule, 50 per page.',
      [rev.id],
      auth,
    );
    const pub = await t.db
      .selectFrom('publication')
      .select(['state', 'released_at', 'cited_decision_revision_ids'])
      .where('id', '=', publicationId)
      .executeTakeFirstOrThrow();
    expect(pub).toEqual({
      state: 'pending',
      released_at: null,
      cited_decision_revision_ids: [rev.id],
    });
  });

  it('an answer reported with declared cites [] still cites the house-scope decision the run manifest holds, and waits as pending', async () => {
    const r = await askRooms(t.db);
    const rev = (
      await proposeDecisionCommand(t.db, r.proposer.actor, r.backendId, {
        commandKey: key(),
        key: 'page-size',
        value: '50 per page',
        rationale: '',
        releaseScope: 'house',
        sourceMessageIds: [],
        expectedHeadRevNo: 0,
      })
    ).body;
    await approveRevisionCommand(t.db, r.authority.actor, rev.id, {
      commandKey: key(),
      expectedHeadRevNo: 0,
    });
    const asker = await attemptRun(r);
    const out = await ask(asker.auth, r);
    const run = await t.db
      .selectFrom('run')
      .select('id')
      .where('task_id', '=', out.task_id)
      .executeTakeFirstOrThrow();
    const auth = await authOf(run.id);
    const manifest = await t.db
      .selectFrom('manifest')
      .select('decision_revision_ids')
      .where('run_id', '=', run.id)
      .executeTakeFirstOrThrow();
    expect(manifest.decision_revision_ids).toContain(rev.id);
    const { publicationId } = await answer(
      out.task_id,
      'Per the house rule, 50 per page.',
      [],
      auth,
    );
    const pub = await t.db
      .selectFrom('publication')
      .select(['state', 'released_at', 'cited_decision_revision_ids'])
      .where('id', '=', publicationId)
      .executeTakeFirstOrThrow();
    expect(pub).toEqual({
      state: 'pending',
      released_at: null,
      cited_decision_revision_ids: [rev.id],
    });
  });
});

describe('INV-08 ask limits', () => {
  it('the 4th ask from a task → limit_exceeded, one P1 to its owner, ask_count stays 3', async () => {
    const r = await askRooms(t.db);
    const asker = await attemptRun(r);
    for (let i = 0; i < 3; i++) {
      const out = await ask(asker.auth, r, `Question ${i}`);
      await t.db
        .updateTable('task')
        .set({ status: 'done' })
        .where('id', '=', out.task_id)
        .execute();
    }
    await expect(ask(asker.auth, r, 'Question 3')).rejects.toMatchObject({
      code: 'limit_exceeded',
    });
    const task = await t.db
      .selectFrom('task')
      .select('ask_count')
      .where('id', '=', asker.taskId)
      .executeTakeFirstOrThrow();
    expect(task.ask_count).toBe(3);
    const p1 = (await notifications('limit_exceeded.ask_count')).filter(
      (n2) => n2.subject_id === asker.taskId,
    );
    expect(p1).toHaveLength(1);
    expect(p1[0]).toMatchObject({ principal_id: r.lead.principalId, priority: 1 });
    expect(await asksOf('asked_from_task_id', asker.taskId)).toHaveLength(3);
  });

  it('the reply-request path: the 4th ask → limit_exceeded and a P1 to the requester; ask_count is copied into the wake request', async () => {
    const r = await askRooms(t.db);
    const run = await replyRun(r);
    const first = await ask(run.auth, r, 'Question 0');
    await t.db
      .updateTable('task')
      .set({ status: 'done' })
      .where('id', '=', first.task_id)
      .execute();
    await t.db
      .updateTable('reply_request')
      .set({ ask_count: 2 })
      .where('id', '=', run.requestId)
      .execute();
    const third = await ask(run.auth, r, 'Question 2');
    await t.db
      .updateTable('task')
      .set({ status: 'done' })
      .where('id', '=', third.task_id)
      .execute();
    await expect(ask(run.auth, r, 'Question 3')).rejects.toMatchObject({ code: 'limit_exceeded' });
    const request = await t.db
      .selectFrom('reply_request')
      .select('ask_count')
      .where('id', '=', run.requestId)
      .executeTakeFirstOrThrow();
    expect(request.ask_count).toBe(3);
    const p1 = (await notifications('limit_exceeded.ask_count')).filter(
      (n2) => n2.subject_id === run.requestId,
    );
    expect(p1).toHaveLength(1);
    expect(p1[0]).toMatchObject({ principal_id: r.lead.principalId, priority: 1 });
  });

  it('a second ask to the same agent pair while the first is open → limit_exceeded with a P1; after the first is done a new ask succeeds', async () => {
    const r = await askRooms(t.db);
    const run = await replyRun(r);
    const first = await ask(run.auth, r, 'First');
    await expect(ask(run.auth, r, 'Second')).rejects.toMatchObject({ code: 'limit_exceeded' });
    expect(
      (await notifications('limit_exceeded.ask_pair')).filter(
        (n2) => n2.subject_id === run.requestId,
      ),
    ).toHaveLength(1);
    await t.db
      .updateTable('task')
      .set({ status: 'done' })
      .where('id', '=', first.task_id)
      .execute();
    const again = await ask(run.auth, r, 'Third');
    expect(again.status).toBe('active');
    const request = await t.db
      .selectFrom('reply_request')
      .select('ask_count')
      .where('id', '=', run.requestId)
      .executeTakeFirstOrThrow();
    expect(request.ask_count).toBe(2);
  });

  it('INV-24 the same JSON-RPC id → one ask task', async () => {
    const r = await askRooms(t.db);
    const run = await replyRun(r);
    const a = await bridgeAsk(t.db, run.auth, { room_id: r.backendId, question: 'Once' }, 'rpc-1');
    const b = await bridgeAsk(t.db, run.auth, { room_id: r.backendId, question: 'Once' }, 'rpc-1');
    expect(b).toEqual(a);
    expect(await asksOf('asked_from_reply_request_id', run.requestId)).toHaveLength(1);
  });

  it('INV-18 an ask from an attempt that is no longer current → fenced, no task', async () => {
    const r = await askRooms(t.db);
    const asker = await attemptRun(r);
    await t.db
      .updateTable('task')
      .set({ current_attempt_no: 2 })
      .where('id', '=', asker.taskId)
      .execute();
    await expect(ask(asker.auth, r)).rejects.toMatchObject({ code: 'fenced' });
    expect(await asksOf('asked_from_task_id', asker.taskId)).toHaveLength(0);
  });
});

describe('release and reject wake the asker (R4)', () => {
  it('release wakes the task asker with a new run on its current attempt; the answer is section 5 of its context; the message is a top-level system message', async () => {
    const r = await askRooms(t.db);
    const asker = await attemptRun(r);
    const out = await ask(asker.auth, r);
    const { publicationId } = await answer(out.task_id);
    await endRun(t.db, { runId: asker.runId, outcome: 'completed' });
    expect((await getTask(t.db, r.lead.actor, asker.taskId)).status).toBe('waiting');
    const before = await t.db
      .selectFrom('run')
      .select('id')
      .where('task_id', '=', asker.taskId)
      .execute();
    await release(r, publicationId);
    const task = await t.db
      .selectFrom('task')
      .select(['status', 'current_attempt_no'])
      .where('id', '=', asker.taskId)
      .executeTakeFirstOrThrow();
    expect(task).toEqual({ status: 'active', current_attempt_no: 1 });
    const runs = await t.db
      .selectFrom('run')
      .select(['id', 'attempt_no', 'state'])
      .where('task_id', '=', asker.taskId)
      .execute();
    expect(runs).toHaveLength(before.length + 1);
    const next = runs.find((x) => !before.some((b) => b.id === x.id));
    expect(next).toMatchObject({ attempt_no: 1, state: 'queued' });
    const c = await claimRun(t.db, next?.id ?? '');
    if (c.status !== 'claimed') throw new Error(c.status);
    expect(c.context).toContain(ANSWER);
    expect(c.context).toContain('Backend');
    const message = await t.db
      .selectFrom('message')
      .selectAll()
      .where('publication_id', '=', publicationId)
      .executeTakeFirstOrThrow();
    expect(message).toMatchObject({
      room_id: r.frontendId,
      reply_to_id: null,
      thread_root_id: null,
    });
    expect((await getTask(t.db, r.lead.actor, asker.taskId)).openAsks).toEqual([
      { roomId: r.backendId, roomName: 'Backend', state: 'released' },
    ]);
  });

  it('reject wakes the task asker and compiles no publication', async () => {
    const r = await askRooms(t.db);
    const asker = await attemptRun(r);
    const out = await ask(asker.auth, r);
    const { publicationId } = await answer(out.task_id);
    await endRun(t.db, { runId: asker.runId, outcome: 'completed' });
    await rejectCommand(t.db, r.disclosureOwner.actor, publicationId, { commandKey: key() });
    const next = await t.db
      .selectFrom('run')
      .select('id')
      .where('task_id', '=', asker.taskId)
      .where('state', '=', 'queued')
      .executeTakeFirstOrThrow();
    const c = await claimRun(t.db, next.id);
    if (c.status !== 'claimed') throw new Error(c.status);
    expect(c.context).not.toContain(ANSWER);
    expect((await getTask(t.db, r.lead.actor, asker.taskId)).openAsks).toEqual([
      { roomId: r.backendId, roomName: 'Backend', state: 'rejected' },
    ]);
  });

  it('release for a reply-request asker: a thread reply by the system, and a new reply request with ask_count and requested_by copied', async () => {
    const r = await askRooms(t.db);
    const run = await replyRun(r);
    const out = await ask(run.auth, r);
    await endRun(t.db, { runId: run.runId, outcome: 'completed' });
    const { publicationId } = await answer(out.task_id);
    await release(r, publicationId);
    const message = await t.db
      .selectFrom('message')
      .selectAll()
      .where('publication_id', '=', publicationId)
      .executeTakeFirstOrThrow();
    expect(message).toMatchObject({
      room_id: r.frontendId,
      reply_to_id: run.messageId,
      thread_root_id: run.messageId,
    });
    const requests = await t.db
      .selectFrom('reply_request')
      .selectAll()
      .where('message_id', '=', run.messageId)
      .orderBy('created_at')
      .execute();
    expect(requests).toHaveLength(2);
    expect(requests[1]).toMatchObject({
      agent_principal_id: r.masterAgentId,
      requested_by: r.lead.principalId,
      ask_count: 1,
      read_only: false,
    });
  });

  it('a Backend ask task cancelled without a publication wakes the asker as rejected, with a P1 to the asker owner', async () => {
    const r = await askRooms(t.db);
    const asker = await attemptRun(r);
    const out = await ask(asker.auth, r);
    await endRun(t.db, { runId: asker.runId, outcome: 'completed' });
    const { cancelTaskCommand } = await import('../tasks/commands.js');
    await cancelTaskCommand(t.db, r.authority.actor, out.task_id, { commandKey: key() });
    const task = await t.db
      .selectFrom('task')
      .select('status')
      .where('id', '=', asker.taskId)
      .executeTakeFirstOrThrow();
    expect(task.status).toBe('active');
    const p1 = (await notifications('task.ask_unanswered')).filter(
      (x) => x.subject_id === asker.taskId,
    );
    expect(p1).toHaveLength(1);
    expect(p1[0]).toMatchObject({ principal_id: r.lead.principalId, priority: 1 });
    expect((await getTask(t.db, r.lead.actor, asker.taskId)).openAsks[0]?.state).toBe('rejected');
  });

  it('an asking attempt run that exits 0 with an open ask → completed; the task waits (dependency), not failed(no_result)', async () => {
    const r = await askRooms(t.db);
    const asker = await attemptRun(r);
    await ask(asker.auth, r);
    await endRun(t.db, { runId: asker.runId, outcome: 'completed' });
    const run = await t.db
      .selectFrom('run')
      .select(['state', 'error'])
      .where('id', '=', asker.runId)
      .executeTakeFirstOrThrow();
    expect(run).toEqual({ state: 'completed', error: null });
    const task = await t.db
      .selectFrom('task')
      .select(['status', 'waiting_kind'])
      .where('id', '=', asker.taskId)
      .executeTakeFirstOrThrow();
    expect(task).toEqual({ status: 'waiting', waiting_kind: 'dependency' });
  });

  it('release supersedes the earlier source_updated publication of the same ask task', async () => {
    const r = await askRooms(t.db);
    const asker = await attemptRun(r);
    const out = await ask(asker.auth, r);
    const first = await answer(out.task_id);
    await release(r, first.publicationId);
    await t.db
      .updateTable('publication')
      .set({ state: 'source_updated' })
      .where('id', '=', first.publicationId)
      .execute();
    const { requestReleaseCommand } = await import('./request.js');
    const second = (
      await requestReleaseCommand(t.db, r.authority.actor, r.backendId, {
        commandKey: key(),
        audienceRoomId: r.frontendId,
        taskId: out.task_id,
        body: 'Fresh answer.',
        citedDecisionRevisionIds: [],
      })
    ).body;
    await release(r, second.id, 'Fresh answer.');
    const old = await t.db
      .selectFrom('publication')
      .select(['state', 'superseded_by'])
      .where('id', '=', first.publicationId)
      .executeTakeFirstOrThrow();
    expect(old).toEqual({ state: 'superseded', superseded_by: second.id });
  });

  it('a superseding re-release does not wake the asker again: the waiting task and the run count stay exactly as they were', async () => {
    const r = await askRooms(t.db);
    const asker = await attemptRun(r);
    const out = await ask(asker.auth, r);
    const first = await answer(out.task_id);
    await release(r, first.publicationId);
    // The woken asker waits again with nothing open: only the guard stops a second wake.
    await t.db
      .updateTable('task')
      .set({ status: 'waiting', waiting_kind: 'dependency' })
      .where('id', '=', asker.taskId)
      .execute();
    const runsBefore = await t.db
      .selectFrom('run')
      .select('id')
      .where('task_id', '=', asker.taskId)
      .execute();
    await t.db
      .updateTable('publication')
      .set({ state: 'source_updated' })
      .where('id', '=', first.publicationId)
      .execute();
    const { requestReleaseCommand } = await import('./request.js');
    const second = (
      await requestReleaseCommand(t.db, r.authority.actor, r.backendId, {
        commandKey: key(),
        audienceRoomId: r.frontendId,
        taskId: out.task_id,
        body: 'Fresh answer.',
        citedDecisionRevisionIds: [],
      })
    ).body;
    await release(r, second.id, 'Fresh answer.');
    const task = await t.db
      .selectFrom('task')
      .select('status')
      .where('id', '=', asker.taskId)
      .executeTakeFirstOrThrow();
    expect(task.status).toBe('waiting');
    const runsAfter = await t.db
      .selectFrom('run')
      .select('id')
      .where('task_id', '=', asker.taskId)
      .execute();
    expect(runsAfter).toHaveLength(runsBefore.length);
  });

  it('a superseding re-release for a reply-request asker creates no further reply request', async () => {
    const r = await askRooms(t.db);
    const run = await replyRun(r);
    const out = await ask(run.auth, r);
    await endRun(t.db, { runId: run.runId, outcome: 'completed' });
    const first = await answer(out.task_id);
    await release(r, first.publicationId);
    const count = async () =>
      (
        await t.db
          .selectFrom('reply_request')
          .select('id')
          .where('message_id', '=', run.messageId)
          .execute()
      ).length;
    expect(await count()).toBe(2);
    await t.db
      .updateTable('publication')
      .set({ state: 'source_updated' })
      .where('id', '=', first.publicationId)
      .execute();
    const { requestReleaseCommand } = await import('./request.js');
    const second = (
      await requestReleaseCommand(t.db, r.authority.actor, r.backendId, {
        commandKey: key(),
        audienceRoomId: r.frontendId,
        taskId: out.task_id,
        body: 'Fresh answer.',
        citedDecisionRevisionIds: [],
      })
    ).body;
    await release(r, second.id, 'Fresh answer.');
    expect(await count()).toBe(2);
  });
});

describe('INV-06 and the grant', () => {
  it('a Home or read-only run cannot ask → forbidden', async () => {
    const r = await askRooms(t.db);
    const run = await replyRun(r);
    await t.db.updateTable('run').set({ read_only: true }).where('id', '=', run.runId).execute();
    await expect(ask(run.auth, r)).rejects.toMatchObject({ code: 'forbidden' });
  });
});

describe('races (deadlock-capable: A holds its first lock, B is proven blocked, A takes its next)', () => {
  it('INV-08 concurrent duplicate pair ask: A holds the pair index entry, B blocks on it, A takes the target room lock and commits; B gets 23505, escalates and leaves its counter unchanged', async () => {
    const r = await askRooms(t.db);
    const asker = await attemptRun(r);
    // A links to its own work task, so B's asker row is not locked by A's foreign key.
    const other = await t.db
      .insertInto('task')
      .values({
        workspace_id: r.workspaceId,
        room_id: r.frontendId,
        requested_in_room_id: r.frontendId,
        output_room_id: r.frontendId,
        kind: 'work',
        title: 'w',
        brief: 'w',
        expected_result: 'w',
        created_by: r.lead.principalId,
        owner_principal_id: r.lead.principalId,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    let loser: Promise<unknown> | undefined;
    await withTx(t.db, async (a) => {
      const row = await a
        .insertInto('task')
        .values({
          workspace_id: r.workspaceId,
          room_id: r.backendId,
          requested_in_room_id: r.frontendId,
          output_room_id: r.backendId,
          asked_from_task_id: other.id,
          kind: 'ask',
          title: 'A',
          brief: 'A',
          expected_result: 'An answer for release',
          created_by: r.masterAgentId,
          owner_principal_id: r.authority.principalId,
          assignee_principal_id: r.backendMasterId,
          status: 'active',
          tool_grant: ['get'],
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      loser = ask(asker.auth, r, 'B').catch((e: unknown) => e);
      await waitUntilBlocked(t.db);
      await appendEvent(a, {
        workspaceId: r.workspaceId,
        roomId: r.backendId,
        kind: 'task.created',
        subjectKind: 'task',
        subjectId: row.id,
        actorPrincipalId: r.masterAgentId,
        realPrincipalId: r.masterAgentId,
        payload: { taskId: row.id, kind: 'ask' },
      });
    });
    expect(await loser).toMatchObject({ code: 'limit_exceeded' });
    expect(await asksOf('asked_from_task_id', asker.taskId)).toHaveLength(0);
    const counter = await t.db
      .selectFrom('task')
      .select('ask_count')
      .where('id', '=', asker.taskId)
      .executeTakeFirstOrThrow();
    expect(counter.ask_count).toBe(0);
    expect(
      (await notifications('limit_exceeded.ask_pair')).filter((x) => x.subject_id === asker.taskId),
    ).toHaveLength(1);
  });

  it('release vs asker cancel: B holds the asker task then wants the Frontend room; A (release) must lock the asker before any room, so there is no deadlock and the release commits', async () => {
    const r = await askRooms(t.db);
    const asker = await attemptRun(r);
    const out = await ask(asker.auth, r);
    const { publicationId } = await answer(out.task_id);
    await endRun(t.db, { runId: asker.runId, outcome: 'completed' });
    let released: Promise<unknown> | undefined;
    await withTx(t.db, async (b) => {
      // B: the cancel path's first lock (task) ...
      await lockTask(b, r.workspaceId, asker.taskId);
      released = release(r, publicationId).catch((e: unknown) => e);
      await waitUntilBlocked(t.db);
      // ... then its room (the status event). Without A locking the asker first, A would hold the
      // rooms and wait for the task while B waits for the room: a deadlock.
      await lockRoom(b, r.frontendId);
    });
    const result = await released;
    expect(result).toMatchObject({ status: 200 });
    const messages = await t.db
      .selectFrom('message')
      .select('id')
      .where('publication_id', '=', publicationId)
      .execute();
    expect(messages).toHaveLength(1);
  });

  it('release of answer 1 vs cancel of a second ask of the same asker: cancel takes the asker before the ask task, so it waits for the release instead of deadlocking', async () => {
    const r = await askRooms(t.db);
    const asker = await attemptRun(r);
    const first = await ask(asker.auth, r, 'First');
    const { publicationId } = await answer(first.task_id);
    const second = await ask(asker.auth, r, 'Second');
    await endRun(t.db, { runId: asker.runId, outcome: 'completed' });
    const { cancelTaskCommand } = await import('../tasks/commands.js');
    const { releaseTx } = await import('./decide.js');
    let cancel: Promise<unknown> | undefined;
    await withTx(t.db, async (a) => {
      // A (release): the asker task first, as release and reject always do.
      await lockAsker(a, r.workspaceId, publicationId);
      cancel = cancelTaskCommand(t.db, r.authority.actor, second.task_id, {
        commandKey: key(),
      }).catch((e: unknown) => e);
      await waitUntilBlocked(t.db);
      // A takes its next locks (rooms, publication) and commits while B waits.
      await releaseTx(a, r.disclosureOwner.actor, publicationId, { body: ANSWER });
    });
    expect(await cancel).toMatchObject({ status: 200 });
    const messages = await t.db
      .selectFrom('message')
      .select('id')
      .where('publication_id', '=', publicationId)
      .execute();
    expect(messages).toHaveLength(1);
    const ended = await t.db
      .selectFrom('task')
      .select('status')
      .where('id', '=', second.task_id)
      .executeTakeFirstOrThrow();
    expect(ended.status).toBe('cancelled');
  });

  it('a reply-request asker P1 for an unanswered ask opens (subject is the asker request in its own room)', async () => {
    const r = await askRooms(t.db);
    const run = await replyRun(r);
    const out = await ask(run.auth, r);
    const { cancelTaskCommand } = await import('../tasks/commands.js');
    await cancelTaskCommand(t.db, r.authority.actor, out.task_id, { commandKey: key() });
    const [p1] = (await notifications('task.ask_unanswered')).filter(
      (x) => x.principal_id === r.lead.principalId,
    );
    expect(p1).toMatchObject({
      subject_kind: 'reply_request',
      subject_id: run.requestId,
      room_id: r.frontendId,
    });
    await expect(
      checkNotificationOpen(t.db, r.lead.actor, {
        subjectKind: p1?.subject_kind ?? '',
        subjectId: p1?.subject_id ?? '',
        roomId: p1?.room_id ?? null,
      }),
    ).resolves.toBeUndefined();
  });

  it('05 Run: an ask attempt acts for the answering room controller at run creation, not the task owner', async () => {
    const r = await askRooms(t.db);
    const asker = await attemptRun(r);
    const out = await ask(asker.auth, r);
    await t.db
      .updateTable('room')
      .set({ controller_principal_id: r.crossOwner.principalId })
      .where('id', '=', r.backendId)
      .execute();
    const task = await t.db
      .selectFrom('task')
      .selectAll()
      .where('id', '=', out.task_id)
      .executeTakeFirstOrThrow();
    expect(task.owner_principal_id).toBe(r.authority.principalId);
    const runId = await withTx(t.db, (tx) => createAttemptRun(tx, task, task.current_attempt_no));
    const run = await t.db
      .selectFrom('run')
      .select('acting_for_principal_id')
      .where('id', '=', runId)
      .executeTakeFirstOrThrow();
    expect(run.acting_for_principal_id).toBe(r.crossOwner.principalId);
  });
});
