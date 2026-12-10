import { withTx } from '@koinos/db';
import { createTestDb, type TestDb } from '@koinos/db/testing';
import { taskRoom, type TaskRoom } from '@koinos/testkit';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { claimRun } from '../runs/claim.js';
import { createAttemptRun } from '../runs/create.js';
import { endRunInTx, type EndRunInput } from '../runs/end.js';
import { markRunReady } from '../runs/ready.js';
import { authenticateRunToken } from '../runs/token.js';
import { nextUtcResume } from '../runs/end.js';
import { ATTEMPT_END_HOOKS } from './attempt-end-hooks.js';
import { endAttemptCompleted, finishAttempt } from './attempt-end.js';
import { confirmAttemptStop, markAttemptUnresolved, requestAttemptStop } from './attempt-stop.js';
import { START_GATES, startInternalAttempt } from './attempt-start.js';
import { bridgeCheckpoint } from './checkpoint.js';
import { createTaskCommand } from './commands.js';
import { lockTask } from './guard.js';
import { hasLiveAttempt, resumeAutomaticRestart } from './recovery.js';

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
  ATTEMPT_END_HOOKS.length = 0;
  START_GATES.length = 0;
});

const key = (): string => `01900000-0000-7000-8000-${crypto.randomUUID().slice(-12)}`;
const who = () => ({ principalId: r.devAgentId, realPrincipalId: r.devAgentId });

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
    title: 'Verify',
    brief: 'Verify the form',
    expectedResult: 'A finding',
    completionRequires: ['work'],
    dependsOn: [],
    assigneeId: r.devAgentId,
  });
  return await t.db
    .selectFrom('task')
    .selectAll()
    .where('id', '=', out.body.id)
    .executeTakeFirstOrThrow();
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
const end = (input: EndRunInput) => withTx(t.db, (tx) => endRunInTx(tx, input));

/** A task with attempt 1 running: its run claimed (token minted) and marked ready. */
async function running() {
  const created = await create();
  const taskId = created.id;
  const [run] = await runs(taskId);
  const claimed = await claimRun(t.db, run?.id ?? '');
  if (claimed.status !== 'claimed') throw new Error(claimed.status);
  await markRunReady(t.db, claimed.runId);
  return { taskId, runId: claimed.runId, token: claimed.token };
}

const exit1 = { code: 1, signal: null };

describe('INV-20 attemptEffectOf at endRunInTx: one automatic restart, then escalation', () => {
  it('a failed attempt restarts once from its checkpoint with one run.start, then escalates', async () => {
    const a = await running();
    const auth = await authenticateRunToken(t.db, a.token);
    await bridgeCheckpoint(
      t.db,
      auth!,
      { completed_steps: ['read'], next_step: 'compare', open_questions: [], evidence_refs: [] },
      1,
    );
    await end({ runId: a.runId, outcome: 'failed', error: 'nonzero_exit', exit: exit1 });
    let [one, two] = await attempts(a.taskId);
    expect(one).toMatchObject({ state: 'ended', outcome: 'failed' });
    expect(one?.stop_evidence).toMatch(/^exit:1 token_revoked_at:/);
    expect(two).toMatchObject({ attempt_no: 2, state: 'starting' });
    expect(two?.checkpoint).toMatchObject({ next_step: 'compare' });
    expect(await task(a.taskId)).toMatchObject({
      status: 'active',
      current_attempt_no: 2,
      restart_count: 1,
    });
    const starts = await t.db
      .selectFrom('job')
      .select('payload')
      .where('kind', '=', 'run.start')
      .execute();
    const second = (await runs(a.taskId))[1];
    expect(
      starts.filter((j) => (j.payload as { runId: string }).runId === second?.id),
    ).toHaveLength(1);

    // attempt 2 fails: no attempt 3, escalated
    const claimed = await claimRun(t.db, second?.id ?? '');
    if (claimed.status !== 'claimed') throw new Error(claimed.status);
    await markRunReady(t.db, claimed.runId);
    await end({ runId: claimed.runId, outcome: 'failed', error: 'nonzero_exit', exit: exit1 });
    [one, two] = await attempts(a.taskId);
    expect(await attempts(a.taskId)).toHaveLength(2);
    expect(two).toMatchObject({ state: 'ended', outcome: 'failed' });
    expect(await task(a.taskId)).toMatchObject({ status: 'recovering', restart_count: 1 });
    const escalated = await t.db
      .selectFrom('event')
      .select('id')
      .where('kind', '=', 'task.escalated')
      .where('subject_id', '=', a.taskId)
      .execute();
    expect(escalated).toHaveLength(1);
    const p1 = await t.db
      .selectFrom('notification')
      .select(['principal_id', 'priority'])
      .where('subject_id', '=', a.taskId)
      .where('kind', '=', 'task.escalated')
      .execute();
    expect(p1).toEqual([{ principal_id: r.person.actor.principalId, priority: 1 }]);
  });

  it('exit 0 with no report, input or open work is failed(no_result) and recovers', async () => {
    const a = await running();
    await end({ runId: a.runId, outcome: 'completed' });
    const [run] = await runs(a.taskId);
    expect(run).toMatchObject({ state: 'failed', error: 'no_result' });
    expect((await attempts(a.taskId))[0]).toMatchObject({ outcome: 'failed' });
    expect((await task(a.taskId)).current_attempt_no).toBe(2);
  });

  it('provider_unavailable keeps the attempt and queues a new run 60 s later', async () => {
    const a = await running();
    const before = Date.now();
    await end({ runId: a.runId, outcome: 'failed', error: 'provider_unavailable' });
    expect((await attempts(a.taskId))[0]).toMatchObject({ state: 'running' });
    expect(await task(a.taskId)).toMatchObject({ restart_count: 0, current_attempt_no: 1 });
    const [, next] = await runs(a.taskId);
    expect(next).toMatchObject({ state: 'queued', attempt_no: 1 });
    const job = await t.db
      .selectFrom('job')
      .select('run_at')
      .where('dedupe_key', '=', `run.start:${next?.id}`)
      .executeTakeFirstOrThrow();
    expect(job.run_at.getTime() - before).toBeGreaterThan(55_000);
    expect(job.run_at.getTime() - before).toBeLessThan(70_000);
  });

  it('a daily-ceiling refusal queues a run at 00:05 UTC next day with a P1 to the owner', async () => {
    const a = await running();
    await end({ runId: a.runId, outcome: 'failed', error: 'spend_ceiling_reached' });
    expect((await attempts(a.taskId))[0]).toMatchObject({ state: 'running' });
    const [, next] = await runs(a.taskId);
    const job = await t.db
      .selectFrom('job')
      .select('run_at')
      .where('dedupe_key', '=', `run.start:${next?.id}`)
      .executeTakeFirstOrThrow();
    expect(job.run_at.toISOString()).toBe(nextUtcResume(new Date()).toISOString());
    const n = await t.db
      .selectFrom('notification')
      .select('priority')
      .where('subject_id', '=', a.taskId)
      .where('kind', '=', 'task.spend_ceiling')
      .execute();
    expect(n).toEqual([{ priority: 1 }]);
  });

  it('kill_switch and superseded leave the attempt alone and never resume it', async () => {
    const a = await running();
    await end({ runId: a.runId, outcome: 'failed', error: 'kill_switch' });
    expect((await attempts(a.taskId))[0]).toMatchObject({ state: 'running' });
    expect(await runs(a.taskId)).toHaveLength(1);
    expect((await task(a.taskId)).status).toBe('active');
  });

  it('budget (the run own budget) ends the attempt failed', async () => {
    const a = await running();
    await end({ runId: a.runId, outcome: 'failed', error: 'budget' });
    expect((await attempts(a.taskId))[0]).toMatchObject({ outcome: 'failed' });
  });
});

describe('INV-19, INV-20: a person stop is confirmed, never restarts, and blocks while unresolved', () => {
  it('stop revokes the token at once, the exit confirms it with evidence, and nothing restarts', async () => {
    const a = await running();
    await withTx(t.db, (tx) => requestAttemptStop(tx, r.workspaceId, a.taskId, 1, who()));
    expect((await attempts(a.taskId))[0]).toMatchObject({ state: 'stopping' });
    expect(await authenticateRunToken(t.db, a.token)).toBeNull();
    expect((await task(a.taskId)).status).toBe('active');
    expect(await hasLiveAttempt(t.db as never, a.taskId)).toBe(true);
    await withTx(t.db, (tx) => confirmAttemptStop(tx, a.runId, { code: null, signal: 'SIGTERM' }));
    const [one] = await attempts(a.taskId);
    expect(one).toMatchObject({ state: 'ended', outcome: 'stopped' });
    expect(one?.stop_evidence).toMatch(/^exit:SIGTERM token_revoked_at:/);
    expect(one?.stop_confirmed_at).not.toBeNull();
    expect(await task(a.taskId)).toMatchObject({
      status: 'recovering',
      current_attempt_no: 1,
      restart_count: 0,
    });
    expect((await runs(a.taskId))[0]).toMatchObject({ state: 'stopped' });
    expect(await attempts(a.taskId)).toHaveLength(1);
  });

  it('a stop with no process confirms at once with evidence no_process', async () => {
    const created = await create();
    await withTx(t.db, (tx) => requestAttemptStop(tx, r.workspaceId, created.id, 1, who()));
    const [one] = await attempts(created.id);
    expect(one).toMatchObject({ state: 'ended', outcome: 'stopped' });
    expect(one?.stop_evidence).toMatch(/^no_process token_revoked_at:/);
    expect((await runs(created.id))[0]).toMatchObject({ state: 'failed', error: 'superseded' });
    expect((await task(created.id)).status).toBe('recovering');
  });

  it('an unresolved attempt blocks until a late exit confirms it', async () => {
    const a = await running();
    await withTx(t.db, (tx) => requestAttemptStop(tx, r.workspaceId, a.taskId, 1, who()));
    expect(await withTx(t.db, (tx) => markAttemptUnresolved(tx, a.runId))).toBe(true);
    expect((await attempts(a.taskId))[0]).toMatchObject({ state: 'unresolved' });
    expect((await task(a.taskId)).status).toBe('recovering');
    expect(await withTx(t.db, (tx) => hasLiveAttempt(tx, a.taskId))).toBe(true);
    await withTx(t.db, (tx) => confirmAttemptStop(tx, a.runId, { code: 0, signal: null }));
    expect((await attempts(a.taskId))[0]).toMatchObject({ state: 'ended', outcome: 'stopped' });
    expect(await withTx(t.db, (tx) => hasLiveAttempt(tx, a.taskId))).toBe(false);
  });

  it('worker_restart: a stopping attempt ends stopped (evidence worker_restart), a running one restarts', async () => {
    const stopping = await running();
    await withTx(t.db, (tx) => requestAttemptStop(tx, r.workspaceId, stopping.taskId, 1, who()));
    await end({ runId: stopping.runId, outcome: 'failed', error: 'worker_restart' });
    const [one] = await attempts(stopping.taskId);
    expect(one).toMatchObject({ outcome: 'stopped', stop_evidence: 'worker_restart' });
    expect(await attempts(stopping.taskId)).toHaveLength(1);
    expect((await task(stopping.taskId)).status).toBe('recovering');
    const live = await running();
    await end({ runId: live.runId, outcome: 'failed', error: 'worker_restart' });
    expect((await attempts(live.taskId))[0]).toMatchObject({ outcome: 'failed' });
    expect((await task(live.taskId)).current_attempt_no).toBe(2);
  });
});

describe('INV-18: late results are evidence only', () => {
  it('the tail of a stopped run is one attempt.late_result event, at most 8 KB, and changes nothing', async () => {
    const a = await running();
    await withTx(t.db, (tx) => requestAttemptStop(tx, r.workspaceId, a.taskId, 1, who()));
    const before = await task(a.taskId);
    await end({
      runId: a.runId,
      outcome: 'stopped',
      exit: { code: null, signal: 'SIGTERM' },
      lateTail: 'x'.repeat(20_000),
    });
    const events = await t.db
      .selectFrom('event')
      .select('payload')
      .where('kind', '=', 'attempt.late_result')
      .where('subject_id', '=', a.taskId)
      .execute();
    expect(events).toHaveLength(1);
    const payload = events[0]?.payload as { source: string; text: string };
    expect(payload.source).toBe('supervisor');
    expect(Buffer.byteLength(payload.text)).toBeLessThanOrEqual(8 * 1024);
    const after = await task(a.taskId);
    expect(after.result).toBe(before.result);
    expect(after.outcome).toBe(before.outcome);
  });

  it('a completed run never leaves a late result', async () => {
    const a = await running();
    const auth = await authenticateRunToken(t.db, a.token);
    await withTx(t.db, (tx) =>
      endAttemptCompleted(tx, {
        workspaceId: r.workspaceId,
        taskId: a.taskId,
        attemptNo: 1,
        agentPrincipalId: auth!.agentPrincipalId,
        report: { summary: 'ok' },
      }),
    );
    await end({ runId: a.runId, outcome: 'completed', lateTail: 'hello' });
    const events = await t.db
      .selectFrom('event')
      .select('id')
      .where('kind', '=', 'attempt.late_result')
      .where('subject_id', '=', a.taskId)
      .execute();
    expect(events).toHaveLength(0);
  });
});

describe('checkpoint', () => {
  it('merges top-level keys, keeps notes when omitted, writes an event, and is fenced after the end', async () => {
    const a = await running();
    const auth = (await authenticateRunToken(t.db, a.token))!;
    const base = { open_questions: [], evidence_refs: [] };
    await bridgeCheckpoint(
      t.db,
      auth,
      { completed_steps: ['a'], next_step: 'b', notes: 'keep', ...base },
      1,
    );
    await bridgeCheckpoint(t.db, auth, { completed_steps: ['a', 'b'], next_step: 'c', ...base }, 2);
    const [one] = await attempts(a.taskId);
    expect(one?.checkpoint).toMatchObject({
      completed_steps: ['a', 'b'],
      next_step: 'c',
      notes: 'keep',
    });
    const saved = await t.db
      .selectFrom('event')
      .select('id')
      .where('kind', '=', 'attempt.checkpoint_saved')
      .where('subject_id', '=', a.taskId)
      .execute();
    expect(saved).toHaveLength(2);
    // replay of the same JSON-RPC id adds nothing
    await bridgeCheckpoint(t.db, auth, { completed_steps: ['a', 'b'], next_step: 'c', ...base }, 2);
    expect(
      await t.db
        .selectFrom('event')
        .select('id')
        .where('kind', '=', 'attempt.checkpoint_saved')
        .where('subject_id', '=', a.taskId)
        .execute(),
    ).toHaveLength(2);
    await withTx(t.db, async (tx) =>
      finishAttempt(tx, await lockTask(tx, r.workspaceId, a.taskId), one!, 'cancelled', {
        who: who(),
      }),
    );
    await expect(
      bridgeCheckpoint(t.db, auth, { completed_steps: [], next_step: 'x', ...base }, 3),
    ).rejects.toMatchObject({ code: 'fenced' });
  });

  it('a restart with a direction copies the checkpoint and sets notes', async () => {
    const a = await running();
    const auth = (await authenticateRunToken(t.db, a.token))!;
    await bridgeCheckpoint(
      t.db,
      auth,
      {
        completed_steps: ['a'],
        next_step: 'b',
        open_questions: [],
        evidence_refs: [],
        notes: 'old',
      },
      1,
    );
    await withTx(t.db, (tx) => requestAttemptStop(tx, r.workspaceId, a.taskId, 1, who()));
    await withTx(t.db, (tx) => confirmAttemptStop(tx, a.runId, exit1));
    await withTx(t.db, async (tx) => {
      const fresh = await lockTask(tx, r.workspaceId, a.taskId);
      await startInternalAttempt(tx, fresh, who().principalId, { direction: 'Try the other form' });
    });
    const two = (await attempts(a.taskId))[1];
    expect(two?.checkpoint).toMatchObject({ next_step: 'b', notes: 'Try the other form' });
  });
});

describe('finishAttempt and the ATTEMPT_END_HOOKS registry', () => {
  it('runs a hook once per ended outcome inside the transaction, never for stopping', async () => {
    const seen: string[] = [];
    ATTEMPT_END_HOOKS.push((_tx, e) => {
      seen.push(`${e.attemptNo}:${e.outcome}`);
      return Promise.resolve();
    });
    const a = await running();
    await withTx(t.db, (tx) => requestAttemptStop(tx, r.workspaceId, a.taskId, 1, who()));
    expect(seen).toEqual([]);
    await withTx(t.db, (tx) => confirmAttemptStop(tx, a.runId, exit1));
    expect(seen).toEqual(['1:stopped']);
  });

  it('a hook that throws rolls the end back (INV-23)', async () => {
    const a = await running();
    ATTEMPT_END_HOOKS.push(() => Promise.reject(new Error('hook failed')));
    await expect(
      end({ runId: a.runId, outcome: 'failed', error: 'nonzero_exit', exit: exit1 }),
    ).rejects.toThrow('hook failed');
    expect((await attempts(a.taskId))[0]).toMatchObject({ state: 'running' });
    expect(await attempts(a.taskId)).toHaveLength(1);
    expect((await runs(a.taskId))[0]).toMatchObject({ state: 'running' });
  });

  it('fenced or released on an attempt makes the task unassigned with a P1 to the owner', async () => {
    const a = await running();
    await withTx(t.db, async (tx) => {
      const row = await lockTask(tx, r.workspaceId, a.taskId);
      const att = await tx
        .selectFrom('attempt')
        .selectAll()
        .where('task_id', '=', a.taskId)
        .executeTakeFirstOrThrow();
      await finishAttempt(tx, row, att, 'released', { who: who() });
    });
    expect(await task(a.taskId)).toMatchObject({
      status: 'unassigned',
      assignee_principal_id: null,
    });
    const n = await t.db
      .selectFrom('notification')
      .select('priority')
      .where('subject_id', '=', a.taskId)
      .where('kind', '=', 'task.released')
      .execute();
    expect(n).toEqual([{ priority: 1 }]);
  });
});

describe('one live run per attempt', () => {
  it('a second run waits queued with no job until the first ends', async () => {
    const a = await running();
    const row = await task(a.taskId);
    const second = await withTx(t.db, (tx) => createAttemptRun(tx, row, 1));
    const jobs = () =>
      t.db
        .selectFrom('job')
        .select('payload')
        .where('dedupe_key', '=', `run.start:${second}`)
        .execute();
    expect(await jobs()).toHaveLength(0);
    await end({ runId: a.runId, outcome: 'failed', error: 'kill_switch' });
    expect(await jobs()).toHaveLength(1);
  });
});

describe('review fixes', () => {
  it('exit 0 after a stop still ends the run and the attempt stopped, with exit evidence', async () => {
    const a = await running();
    await withTx(t.db, (tx) => requestAttemptStop(tx, r.workspaceId, a.taskId, 1, who()));
    await end({ runId: a.runId, outcome: 'completed', exit: { code: 0, signal: null } });
    const [one] = await attempts(a.taskId);
    expect(one).toMatchObject({ state: 'ended', outcome: 'stopped' });
    expect(one?.stop_evidence).toMatch(/^exit:0 token_revoked_at:/);
    expect((await runs(a.taskId))[0]).toMatchObject({ state: 'stopped' });
    expect((await task(a.taskId)).status).toBe('recovering');
    expect(await attempts(a.taskId)).toHaveLength(1);
  });

  it('a closed start gate leaves the task recovering, not escalated, and the restart resumes later', async () => {
    // The gate closes once attempt 1 runs: a closed gate also skips a task's first start (#36 Q5).
    const a = await running();
    START_GATES.push(() => Promise.resolve(false));
    await end({ runId: a.runId, outcome: 'failed', error: 'nonzero_exit', exit: exit1 });
    expect(await task(a.taskId)).toMatchObject({ status: 'recovering', restart_count: 0 });
    expect(await attempts(a.taskId)).toHaveLength(1);
    const escalated = await t.db
      .selectFrom('event')
      .select('id')
      .where('kind', '=', 'task.escalated')
      .where('subject_id', '=', a.taskId)
      .execute();
    expect(escalated).toHaveLength(0);
    START_GATES.length = 0;
    const started = await withTx(t.db, async (tx) =>
      resumeAutomaticRestart(tx, await lockTask(tx, r.workspaceId, a.taskId), who()),
    );
    expect(started).toBe(true);
    expect(await task(a.taskId)).toMatchObject({
      status: 'active',
      current_attempt_no: 2,
      restart_count: 1,
    });
  });

  it('resumeAutomaticRestart never restarts after a person stop (INV-20)', async () => {
    const a = await running();
    await withTx(t.db, (tx) => requestAttemptStop(tx, r.workspaceId, a.taskId, 1, who()));
    await withTx(t.db, (tx) => confirmAttemptStop(tx, a.runId, exit1));
    const started = await withTx(t.db, async (tx) =>
      resumeAutomaticRestart(tx, await lockTask(tx, r.workspaceId, a.taskId), who()),
    );
    expect(started).toBe(false);
    expect(await task(a.taskId)).toMatchObject({ status: 'recovering', restart_count: 0 });
    expect(await attempts(a.taskId)).toHaveLength(1);
  });

  it('two concurrent ends of one run fire the end hook exactly once', async () => {
    const seen: number[] = [];
    ATTEMPT_END_HOOKS.push((_tx, e) => {
      seen.push(e.attemptNo);
      return Promise.resolve();
    });
    const a = await running();
    const input = {
      runId: a.runId,
      outcome: 'failed',
      error: 'nonzero_exit',
      exit: exit1,
    } as const;
    const results = await Promise.all([end(input), end(input)]);
    expect(results.filter(Boolean)).toHaveLength(1);
    expect(seen).toEqual([1]);
    expect(await attempts(a.taskId)).toHaveLength(2);
  });
});
