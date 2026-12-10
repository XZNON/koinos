import { withTx, type Tx } from '@koinos/db';
import { sql } from 'kysely';
import { createTestDb, type TestDb } from '@koinos/db/testing';
import { taskRoom, type TaskRoom } from '@koinos/testkit';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { postMessage, postMessageCommand } from '../chat/messages.js';
import { claimRun } from '../runs/claim.js';
import { endRunInTx } from '../runs/end.js';
import { markRunReady } from '../runs/ready.js';
import { authenticateRunToken } from '../runs/token.js';
import { START_GATES } from './attempt-start.js';
import { requestAttemptStop } from './attempt-stop.js';
import { createTaskCommand } from './commands.js';
import { lockTask } from './guard.js';
import { bridgeRequestInput } from './request-input.js';
import { stopTaskCommand } from './stop-restart.js';

let t: TestDb;
let r: TaskRoom;
beforeAll(async () => {
  t = await createTestDb();
  r = await taskRoom(t.db);
});
afterAll(async () => {
  await t.destroy();
});
afterEach(() => {
  START_GATES.length = 0;
});

const key = (): string => `01900000-0000-7000-8000-${crypto.randomUUID().slice(-12)}`;
const asked = () => r.assignee;

async function create() {
  const room = await t.db
    .selectFrom('room')
    .select('control_generation')
    .where('id', '=', r.roomId)
    .executeTakeFirstOrThrow();
  const out = await createTaskCommand(t.db, r.person.actor, r.roomId, {
    commandKey: key(),
    controlGeneration: room.control_generation,
    kind: 'work',
    title: 'Build',
    brief: 'Build the form',
    expectedResult: 'A form',
    completionRequires: ['work'],
    dependsOn: [],
    assigneeId: r.devAgentId,
  });
  return out.body.id;
}

const task = (id: string) =>
  t.db.selectFrom('task').selectAll().where('id', '=', id).executeTakeFirstOrThrow();
const attempts = (id: string) =>
  t.db.selectFrom('attempt').selectAll().where('task_id', '=', id).orderBy('attempt_no').execute();
const runs = (id: string) =>
  t.db
    .selectFrom('run')
    .selectAll()
    .where('task_id', '=', id)
    .orderBy('created_at')
    .orderBy('id')
    .execute();

/** A task with attempt 1 running; returns the run's auth. */
async function running() {
  const taskId = await create();
  const [run] = await runs(taskId);
  const claimed = await claimRun(t.db, run?.id ?? '');
  if (claimed.status !== 'claimed') throw new Error(claimed.status);
  await markRunReady(t.db, claimed.runId);
  const auth = await authenticateRunToken(t.db, claimed.token);
  if (!auth) throw new Error('no auth');
  return { taskId, runId: claimed.runId, auth };
}

const ask = (a: Awaited<ReturnType<typeof running>>, personId = asked().principalId, id = 1) =>
  bridgeRequestInput(t.db, a.auth, { person_id: personId, question: 'Which postcode format?' }, id);

const reply = (threadRootId: string, actor = asked().actor, commandKey = key()) =>
  postMessageCommand(t.db, actor, r.roomId, {
    commandKey,
    body: 'UK format',
    threadRootId,
    replyToId: threadRootId,
    addressedIds: [],
  });

const exit0 = { code: 0, signal: null };
const finishRun = (runId: string) =>
  withTx(t.db, (tx) => endRunInTx(tx, { runId, outcome: 'completed', exit: exit0 }));

describe('request_input (S7c, 07)', () => {
  it('parks the task waiting(input) with a question message and a P1, the attempt stays live', async () => {
    const a = await running();
    const out = await ask(a);
    const row = await task(a.taskId);
    expect(row).toMatchObject({
      status: 'waiting',
      waiting_kind: 'input',
      waiting_on_principal_id: asked().principalId,
      waiting_message_id: out.message_id,
    });
    const msg = await t.db
      .selectFrom('message')
      .selectAll()
      .where('id', '=', out.message_id)
      .executeTakeFirstOrThrow();
    expect(msg).toMatchObject({
      room_id: r.roomId,
      author_principal_id: r.devAgentId,
      run_id: a.runId,
      addressed_ids: [],
    });
    expect(msg.body).toContain('Which postcode format?');
    const notes = await t.db
      .selectFrom('notification')
      .selectAll()
      .where('subject_id', '=', a.taskId)
      .where('principal_id', '=', asked().principalId)
      .execute();
    expect(notes).toMatchObject([{ priority: 1, kind: 'task.input_requested' }]);
    expect((await attempts(a.taskId))[0]).toMatchObject({ state: 'running' });
    // An agent's question routes nobody (INV-08): no reply request.
    expect(
      await t.db
        .selectFrom('reply_request')
        .select('id')
        .where('message_id', '=', msg.id)
        .execute(),
    ).toHaveLength(0);
  });

  it('is idempotent on the JSON-RPC id and a second ask while waiting is conflict', async () => {
    const a = await running();
    const one = await ask(a, asked().principalId, 7);
    expect(await ask(a, asked().principalId, 7)).toEqual(one);
    await expect(ask(a, asked().principalId, 8)).rejects.toMatchObject({ code: 'conflict' });
    expect(
      await t.db.selectFrom('message').select('id').where('run_id', '=', a.runId).execute(),
    ).toHaveLength(1);
  });

  it('only a person who is a direct member can be asked', async () => {
    const a = await running();
    for (const id of [r.askOnly.principalId, r.stranger.principalId, r.devAgentId]) {
      await expect(ask(a, id)).rejects.toMatchObject({ code: 'forbidden' });
    }
    expect((await task(a.taskId)).status).toBe('active');
  });

  it('INV-18 a non-current attempt is fenced and changes nothing', async () => {
    const a = await running();
    await t.db
      .updateTable('task')
      .set({ current_attempt_no: 2 })
      .where('id', '=', a.taskId)
      .execute();
    await expect(ask(a)).rejects.toMatchObject({ code: 'fenced' });
    expect((await task(a.taskId)).status).toBe('active');
  });

  it('a run that exits 0 after asking is completed, not no_result, and the task keeps waiting', async () => {
    const a = await running();
    await ask(a);
    await finishRun(a.runId);
    expect((await runs(a.taskId))[0]).toMatchObject({ state: 'completed' });
    expect(await task(a.taskId)).toMatchObject({ status: 'waiting', current_attempt_no: 1 });
    expect((await attempts(a.taskId))[0]).toMatchObject({ state: 'running' });
  });

  it('R3: the asked person replying in the thread wakes it with a new run on the same attempt, no restart', async () => {
    const a = await running();
    const q = await ask(a);
    await finishRun(a.runId);
    const out = await reply(q.message_id);
    expect(out.status).toBe(201);
    expect(out.body.replyRequests).toEqual([]);
    expect(await task(a.taskId)).toMatchObject({
      status: 'active',
      current_attempt_no: 1,
      restart_count: 0,
      waiting_kind: null,
      waiting_message_id: null,
    });
    const all = await runs(a.taskId);
    expect(all).toHaveLength(2);
    expect(all[1]).toMatchObject({ attempt_no: 1, state: 'queued', read_only: false });
    expect(await attempts(a.taskId)).toHaveLength(1);
    const wake = await t.db
      .selectFrom('event')
      .select('payload')
      .where('subject_id', '=', a.taskId)
      .where('kind', '=', 'task.status_changed')
      .where((eb) => eb('payload', '@>', JSON.stringify({ event: 'wake' })))
      .executeTakeFirstOrThrow();
    expect(wake.payload).toMatchObject({
      waitingMessageId: q.message_id,
      replyMessageId: out.body.message.id,
    });
  });

  it('a reply before the asking run exits does not turn its exit 0 into no_result; the second run starts after it', async () => {
    const a = await running();
    const q = await ask(a);
    await reply(q.message_id);
    await finishRun(a.runId);
    const all = await runs(a.taskId);
    expect(all[0]).toMatchObject({ state: 'completed' });
    expect(await task(a.taskId)).toMatchObject({ status: 'active', current_attempt_no: 1 });
    expect((await attempts(a.taskId))[0]).toMatchObject({ state: 'running' });
    expect(
      await t.db
        .selectFrom('job')
        .select('id')
        .where('kind', '=', 'run.start')
        .where((eb) => eb('payload', '@>', JSON.stringify({ runId: all[1]?.id })))
        .execute(),
    ).toHaveLength(1);
  });

  it('compiler section 4: the woken run sees the question and the answer even with more than 60 newer messages', async () => {
    const a = await running();
    const q = await ask(a);
    await finishRun(a.runId);
    const out = await postMessageCommand(t.db, asked().actor, r.roomId, {
      commandKey: key(),
      body: 'Answer ZZ-POSTCODE-UK',
      threadRootId: q.message_id,
      replyToId: q.message_id,
      addressedIds: [],
    });
    for (let i = 0; i < 65; i++) {
      await postMessageCommand(t.db, r.person.actor, r.roomId, {
        commandKey: key(),
        body: `chatter ${i}`,
        addressedIds: [],
      });
    }
    const woken = (await runs(a.taskId))[1];
    const claimed = await claimRun(t.db, woken?.id ?? '');
    expect(claimed.status).toBe('claimed');
    const manifest = await t.db
      .selectFrom('manifest')
      .select(['context', 'sources'])
      .where('run_id', '=', woken?.id ?? '')
      .executeTakeFirstOrThrow();
    expect(manifest.context).toContain('Answer ZZ-POSTCODE-UK');
    expect(manifest.context).toContain('Which postcode format?');
    expect(manifest.context).not.toContain('chatter 0');
    const sources = manifest.sources as unknown as { id: string; reason: string }[];
    expect(sources).toContainEqual(
      expect.objectContaining({ id: out.body.message.id, reason: 'task-state' }),
    );
  });

  it('respond twice by the same command key is idempotent: one wake, one run', async () => {
    const a = await running();
    const q = await ask(a);
    const k = key();
    const one = await reply(q.message_id, asked().actor, k);
    const two = await reply(q.message_id, asked().actor, k);
    expect(two.body).toEqual(one.body);
    expect(await runs(a.taskId)).toHaveLength(2);
    // A second reply under a new key no longer matches a waiting task.
    await reply(q.message_id);
    expect(await runs(a.taskId)).toHaveLength(2);
  });

  it('another person, or another thread, does not wake it', async () => {
    const a = await running();
    const q = await ask(a);
    await reply(q.message_id, r.person.actor);
    await reply(q.message_id, r.reviewer.actor);
    const other = await postMessageCommand(t.db, asked().actor, r.roomId, {
      commandKey: key(),
      body: 'unrelated',
      addressedIds: [],
    });
    await reply(other.body.message.id);
    expect(await task(a.taskId)).toMatchObject({ status: 'waiting' });
    expect(await runs(a.taskId)).toHaveLength(1);
  });

  it('a pending handoff gate does not stop a wake: the run goes on the live attempt', async () => {
    const a = await running();
    const q = await ask(a);
    START_GATES.push(() => Promise.resolve(false));
    await reply(q.message_id);
    expect(await task(a.taskId)).toMatchObject({ status: 'active', current_attempt_no: 1 });
    expect(await runs(a.taskId)).toHaveLength(2);
  });

  it('a stop while waiting goes to recovering and a later reply wakes nothing', async () => {
    const a = await running();
    const q = await ask(a);
    await finishRun(a.runId);
    const stopped = await stopTaskCommand(t.db, r.person.actor, a.taskId, {
      commandKey: key(),
      attemptNo: 1,
    });
    expect(stopped.body).toMatchObject({ state: 'ended', outcome: 'stopped' });
    expect(await task(a.taskId)).toMatchObject({
      status: 'recovering',
      waiting_kind: null,
      waiting_on_principal_id: null,
      waiting_message_id: null,
    });
    const out = await reply(q.message_id);
    expect(out.status).toBe(201);
    expect(await task(a.taskId)).toMatchObject({ status: 'recovering' });
    expect(await runs(a.taskId)).toHaveLength(1);
  });

  describe('race: a reply and a stop on the same waiting task (04 lock order task -> room)', () => {
    const who = () => ({
      principalId: r.person.principalId,
      realPrincipalId: r.person.principalId,
    });

    async function waitBlocked(): Promise<void> {
      for (let i = 0; i < 100; i++) {
        const { rows } = await sql<{ n: string }>`SELECT count(*) AS n FROM pg_stat_activity
          WHERE datname = current_database() AND wait_event_type = 'Lock'`.execute(t.db);
        if (Number(rows[0]?.n) > 0) return;
        await new Promise((res) => setTimeout(res, 50));
      }
      throw new Error('the second transaction never blocked on a lock');
    }

    /** `first` takes its locks and pauses; `second` starts and must block; then `first` finishes. */
    async function interleave<B>(
      first: (tx: Tx, pause: () => Promise<void>) => Promise<unknown>,
      second: () => Promise<B>,
    ) {
      let release!: () => void;
      const gate = new Promise<void>((res) => (release = res));
      let paused!: () => void;
      const ready = new Promise<void>((res) => (paused = res));
      const a = withTx(t.db, (tx) =>
        first(tx, async () => {
          paused();
          await gate;
        }),
      ).then(
        () => ({ ok: true as const }),
        (e: unknown) => ({ ok: false as const, e }),
      );
      await ready;
      const b = second().then(
        (v) => ({ ok: true as const, v }),
        (e: unknown) => ({ ok: false as const, e }),
      );
      await waitBlocked();
      release();
      return { a: await a, b: await b };
    }

    async function waitingTask() {
      const a = await running();
      const q = await ask(a);
      await finishRun(a.runId);
      return { ...a, q };
    }

    async function settled(taskId: string) {
      expect(await task(taskId)).toMatchObject({ status: 'recovering' });
      const all = await attempts(taskId);
      expect(all.filter((x) => x.state !== 'ended')).toHaveLength(0);
      expect(all[0]).toMatchObject({ outcome: 'stopped' });
      for (const run of (await runs(taskId)).slice(1)) {
        expect(run).toMatchObject({ state: 'failed', error: 'superseded' });
      }
    }

    it('stop holds the task lock, the reply blocks, the stop commits: no wake, recovering', async () => {
      const a = await waitingTask();
      const out = await interleave(
        async (tx, pause) => {
          await lockTask(tx, r.workspaceId, a.taskId);
          await pause();
          await requestAttemptStop(tx, r.workspaceId, a.taskId, 1, who());
        },
        () => reply(a.q.message_id),
      );
      expect(out.a.ok).toBe(true);
      expect(out.b.ok).toBe(true);
      expect(await runs(a.taskId)).toHaveLength(1);
      await settled(a.taskId);
    });

    it('the reply holds the locks and wakes, the stop blocks, then stops the woken attempt: wake run superseded', async () => {
      const a = await waitingTask();
      const out = await interleave(
        async (tx, pause) => {
          await postMessage(tx, asked().actor, r.roomId, {
            commandKey: key(),
            body: 'UK format',
            threadRootId: a.q.message_id,
            replyToId: a.q.message_id,
            addressedIds: [],
          });
          await pause();
        },
        () => stopTaskCommand(t.db, r.person.actor, a.taskId, { commandKey: key(), attemptNo: 1 }),
      );
      expect(out.a.ok).toBe(true);
      expect(out.b.ok).toBe(true);
      expect(await runs(a.taskId)).toHaveLength(2);
      await settled(a.taskId);
    });
  });
});
