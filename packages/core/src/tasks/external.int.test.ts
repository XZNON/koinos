import { sql } from 'kysely';
import { claim as claimJob, complete, withTx } from '@koinos/db';
import { createTestDb, type TestDb } from '@koinos/db/testing';
import { personWithPat, taskRoom, type TaskRoom } from '@koinos/testkit';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { authenticatePat, type PatAuth } from '../pat/token.js';
import { resumeSkippedTask } from '../handoffs/resume.js';
import { START_GATES, startInternalAttempt } from './attempt-start.js';
import { finishAttempt } from './attempt-end.js';
import { requestAttemptStop } from './attempt-stop.js';
import { cancelTaskCommand, createTaskCommand } from './commands.js';
import { claimTask, expireLease, releaseTask, renewLease } from './external.js';
import { lockTask } from './guard.js';
import { offerTo } from './lifecycle.js';
import { patCheckpoint, patReport, patRequestInput } from './pat-bridge.js';
import { resumeAutomaticRestart } from './recovery.js';

let t: TestDb;
let r: TaskRoom;
beforeAll(async () => {
  t = await createTestDb();
  r = await taskRoom(t.db);
});
afterAll(async () => {
  await t.destroy();
});

const key = (): string => `01900000-0000-7000-8000-${crypto.randomUUID().slice(-12)}`;
const T0 = new Date('2026-06-01T10:00:00.000Z');
const min = (n: number): Date => new Date(T0.getTime() + n * 60_000);

async function newTask(over: Record<string, unknown> = {}) {
  const room = await t.db
    .selectFrom('room')
    .select('control_generation')
    .where('id', '=', r.roomId)
    .executeTakeFirstOrThrow();
  const out = await createTaskCommand(t.db, r.person.actor, r.roomId, {
    commandKey: key(),
    controlGeneration: room.control_generation,
    kind: 'work',
    title: 'Fix the form',
    brief: 'Fix it',
    expectedResult: 'A fixed form',
    completionRequires: ['work'],
    dependsOn: [],
    ...over,
  });
  return out.body;
}

async function patFor(person = r.person): Promise<PatAuth> {
  const p = await personWithPat(t.db, { person });
  const auth = await authenticatePat(t.db, p.token, new Date());
  if (!auth) throw new Error('pat did not authenticate');
  return auth;
}

const taskRow = (id: string) =>
  t.db.selectFrom('task').selectAll().where('id', '=', id).executeTakeFirstOrThrow();
const attemptRow = (id: string, no: number) =>
  t.db
    .selectFrom('attempt')
    .selectAll()
    .where('task_id', '=', id)
    .where('attempt_no', '=', no)
    .executeTakeFirstOrThrow();
const events = (taskId: string, kind: string) =>
  t.db
    .selectFrom('event')
    .selectAll()
    .where('subject_id', '=', taskId)
    .where('kind', '=', kind)
    .execute();
const p1s = (taskId: string, kind: string) =>
  t.db
    .selectFrom('notification')
    .selectAll()
    .where('subject_id', '=', taskId)
    .where('kind', '=', kind)
    .execute();
const code = (p: Promise<unknown>) =>
  p.then(
    () => 'ok',
    (e: { code?: string }) => e.code ?? 'error',
  );
const claim = (auth: PatAuth, taskId: string, now = T0) =>
  claimTask(t.db, auth, { command_key: key(), task_id: taskId }, now);
const cp = (auth: PatAuth, taskId: string, attemptNo: number, now: Date, ck = key()) =>
  patCheckpoint(
    t.db,
    auth,
    {
      command_key: ck,
      task_id: taskId,
      attempt_no: attemptNo,
      completed_steps: ['a'],
      next_step: 'b',
      open_questions: [],
      evidence_refs: [],
    },
    now,
  );

describe('INV-21 claim', () => {
  it('claims an unassigned task: external running attempt, 10-minute lease, one expiry job', async () => {
    const auth = await patFor();
    const task = await newTask();
    const out = await claim(auth, task.id);
    expect(out.attempt_no).toBe(1);
    expect(out.lease_expires_at).toBe(min(10).toISOString());
    const a = await attemptRow(task.id, 1);
    expect([a.executor_kind, a.state, a.executor_principal_id]).toEqual([
      'external',
      'running',
      auth.agent.principalId,
    ]);
    expect(a.lease_expires_at?.toISOString()).toBe(min(10).toISOString());
    const row = await taskRow(task.id);
    expect([row.status, row.assignee_principal_id]).toEqual(['active', auth.agent.principalId]);
    const jobs = await t.db
      .selectFrom('job')
      .selectAll()
      .where('dedupe_key', '=', `lease:${task.id}:1`)
      .execute();
    expect(jobs).toHaveLength(1);
    expect(jobs[0]?.kind).toBe('attempt.lease_expiry');
    expect(jobs[0]?.run_at.toISOString()).toBe(min(10).toISOString());
  });

  it('claims a task offered to the person; the previous checkpoint is copied', async () => {
    const auth = await patFor();
    const task = await newTask({ assigneeId: r.person.principalId });
    expect((await taskRow(task.id)).status).toBe('offered');
    const first = await claim(auth, task.id);
    await cp(auth, task.id, 1, min(1));
    await releaseTask(
      t.db,
      auth,
      { command_key: key(), task_id: task.id, attempt_no: first.attempt_no },
      min(2),
    );
    const second = await claim(auth, task.id, min(3));
    expect(second.attempt_no).toBe(2);
    expect(second.checkpoint).toMatchObject({ next_step: 'b' });
  });

  it('ruling 9: an offer to an external agent notifies the person it acts for (P2)', async () => {
    const auth = await patFor();
    const task = await newTask();
    await t.db
      .updateTable('task')
      .set({ status: 'offered', assignee_principal_id: auth.agent.principalId })
      .where('id', '=', task.id)
      .execute();
    await withTx(t.db, async (tx) =>
      offerTo(tx, await lockTask(tx, r.workspaceId, task.id), {
        principalId: r.person.principalId,
        realPrincipalId: r.person.principalId,
      }),
    );
    const n = await p1s(task.id, 'task.offered');
    expect(n.map((x) => [x.principal_id, x.priority])).toContainEqual([r.person.principalId, 2]);
    expect((await claim(auth, task.id)).attempt_no).toBe(1);
  });

  it('guards: wrong status, no access, non owner, closed start gate', async () => {
    const auth = await patFor();
    const task = await newTask();
    await claim(auth, task.id);
    expect(await code(claim(await patFor(), task.id))).toBe('conflict');
    const fresh = await newTask();
    expect(await code(claim(await patFor(r.assignee), fresh.id))).toBe('forbidden');
    expect(await code(claim(await patFor(r.stranger), fresh.id))).toBe('not_found');
    expect(await code(claim(await patFor(r.askOnly), fresh.id))).toBe('not_found');
    const gate = (): Promise<boolean> => Promise.resolve(false);
    START_GATES.push(gate);
    try {
      expect(await code(claim(auth, fresh.id))).toBe('conflict');
    } finally {
      START_GATES.splice(START_GATES.indexOf(gate), 1);
    }
    expect(await code(claim(auth, fresh.id))).toBe('ok');
  });

  it('INV-18 one worker: no external claim beside a live internal attempt', async () => {
    const auth = await patFor();
    const task = await newTask({ assigneeId: r.devAgentId });
    expect((await taskRow(task.id)).current_attempt_no).toBe(1);
    await t.db
      .updateTable('task')
      .set({ status: 'unassigned', assignee_principal_id: null })
      .where('id', '=', task.id)
      .execute();
    expect(await code(claim(auth, task.id))).toBe('conflict');
  });
});

describe('INV-21 lease expiry and late results', () => {
  it('no renewal: fenced at expiry, the task returns to unassigned, later calls are evidence', async () => {
    const auth = await patFor();
    const task = await newTask();
    await claim(auth, task.id);
    expect(await expireLease(t.db, { taskId: task.id, attemptNo: 1 }, min(9))).toBe('rearmed');
    expect((await attemptRow(task.id, 1)).state).toBe('running');
    expect(await expireLease(t.db, { taskId: task.id, attemptNo: 1 }, min(10))).toBe('fenced');
    const a = await attemptRow(task.id, 1);
    expect([a.state, a.outcome]).toEqual(['ended', 'fenced']);
    const row = await taskRow(task.id);
    expect([row.status, row.assignee_principal_id]).toEqual(['unassigned', null]);
    expect(await p1s(task.id, 'task.fenced')).toHaveLength(1);
    // Redelivery changes nothing.
    expect(await expireLease(t.db, { taskId: task.id, attemptNo: 1 }, min(11))).toBe('noop');
    expect(await events(task.id, 'attempt.ended')).toHaveLength(1);
    expect(await p1s(task.id, 'task.fenced')).toHaveLength(1);
    // Late results: fenced, one evidence event per command key, task untouched.
    const ck = key();
    expect(await code(cp(auth, task.id, 1, min(12), ck))).toBe('fenced');
    expect(await code(cp(auth, task.id, 1, min(12), ck))).toBe('fenced');
    expect(await events(task.id, 'attempt.late_result')).toHaveLength(1);
    expect((await taskRow(task.id)).status).toBe('unassigned');
    expect(
      await code(
        patReport(
          t.db,
          auth,
          {
            command_key: key(),
            task_id: task.id,
            attempt_no: 1,
            summary: 'late',
            evidence_refs: [],
            cited_decision_revision_ids: [],
          },
          min(12),
        ),
      ),
    ).toBe('fenced');
    expect(await events(task.id, 'attempt.late_result')).toHaveLength(2);
    expect(
      await code(
        renewLease(t.db, auth, { command_key: key(), task_id: task.id, attempt_no: 1 }, min(12)),
      ),
    ).toBe('fenced');
  });

  it('ruling 1: a write at or after lease_expires_at is fenced before the job runs', async () => {
    const auth = await patFor();
    const task = await newTask();
    await claim(auth, task.id);
    expect(await code(cp(auth, task.id, 1, min(10)))).toBe('fenced');
    expect(await events(task.id, 'attempt.late_result')).toHaveLength(1);
    expect((await attemptRow(task.id, 1)).state).toBe('running');
    expect(
      await code(
        renewLease(t.db, auth, { command_key: key(), task_id: task.id, attempt_no: 1 }, min(10)),
      ),
    ).toBe('fenced');
  });

  it('ruling 3: an attempt the PAT does not hold is forbidden and leaves no late result', async () => {
    const holder = await patFor();
    const other = await patFor();
    const task = await newTask();
    await claim(holder, task.id);
    expect(await code(cp(other, task.id, 1, min(1)))).toBe('forbidden');
    expect(
      await code(
        renewLease(t.db, other, { command_key: key(), task_id: task.id, attempt_no: 1 }, min(1)),
      ),
    ).toBe('forbidden');
    expect(await events(task.id, 'attempt.late_result')).toHaveLength(0);
  });

  it('renew extends the lease, moves the job, and a stale claimed job re-arms instead of fencing', async () => {
    const auth = await patFor();
    const task = await newTask();
    await claim(auth, task.id);
    const out = await renewLease(
      t.db,
      auth,
      { command_key: key(), task_id: task.id, attempt_no: 1 },
      min(5),
    );
    expect(out.lease_expires_at).toBe(min(15).toISOString());
    const job = await t.db
      .selectFrom('job')
      .selectAll()
      .where('dedupe_key', '=', `lease:${task.id}:1`)
      .executeTakeFirstOrThrow();
    expect(job.run_at.toISOString()).toBe(min(15).toISOString());
    expect(await events(task.id, 'attempt.lease_renewed')).toHaveLength(1);
    // The job fires (made due) while the lease still runs: its own claim goes back to queued.
    await t.db
      .updateTable('job')
      .set({ run_at: sql<Date>`now() - interval '1 second'` })
      .where('id', '=', job.id)
      .execute();
    const claimed = (await claimJob(t.db, 'worker', 1000)).filter((j) => j.id === job.id);
    expect(claimed).toHaveLength(1);
    const c = claimed[0]!;
    expect(await expireLease(t.db, { taskId: task.id, attemptNo: 1 }, min(6), c)).toBe('rearmed');
    expect(await complete(t.db, c)).toBe(false);
    const after = await t.db
      .selectFrom('job')
      .selectAll()
      .where('id', '=', job.id)
      .executeTakeFirstOrThrow();
    expect([after.state, after.run_at.toISOString(), after.attempts]).toEqual([
      'queued',
      min(15).toISOString(),
      0,
    ]);
    expect((await attemptRow(task.id, 1)).state).toBe('running');
  });

  it('revoking the PAT keeps the lease; expiry still fences', async () => {
    const p = await personWithPat(t.db, { person: r.person });
    const auth = (await authenticatePat(t.db, p.token, new Date()))!;
    const task = await newTask();
    await claim(auth, task.id);
    await t.db
      .updateTable('personal_access_token')
      .set({ revoked_at: new Date() })
      .where('id', '=', p.patId)
      .execute();
    expect((await attemptRow(task.id, 1)).state).toBe('running');
    expect(await expireLease(t.db, { taskId: task.id, attemptNo: 1 }, min(10))).toBe('fenced');
  });
});

describe('release, waiting, report, cancel, stop', () => {
  it('release ends released, the task is unassigned, the owner gets a P1; a stale number is refused', async () => {
    const auth = await patFor();
    const task = await newTask();
    await claim(auth, task.id);
    expect(
      await code(
        releaseTask(t.db, auth, { command_key: key(), task_id: task.id, attempt_no: 7 }, min(1)),
      ),
    ).toBe('not_found');
    const out = await releaseTask(
      t.db,
      auth,
      { command_key: key(), task_id: task.id, attempt_no: 1 },
      min(1),
    );
    expect(out.task_status).toBe('unassigned');
    expect((await attemptRow(task.id, 1)).outcome).toBe('released');
    expect((await p1s(task.id, 'task.released'))[0]?.principal_id).toBe(r.person.principalId);
    expect(
      await code(
        releaseTask(t.db, auth, { command_key: key(), task_id: task.id, attempt_no: 1 }, min(2)),
      ),
    ).toBe('fenced');
  });

  it('ruling 2: expiry while waiting moves waiting to unassigned and clears the waiting fields', async () => {
    const auth = await patFor();
    const task = await newTask();
    await claim(auth, task.id);
    await patRequestInput(
      t.db,
      auth,
      {
        command_key: key(),
        task_id: task.id,
        attempt_no: 1,
        person_id: r.person.principalId,
        question: 'Which form?',
      },
      min(1),
    );
    expect((await taskRow(task.id)).status).toBe('waiting');
    expect(await expireLease(t.db, { taskId: task.id, attemptNo: 1 }, min(10))).toBe('fenced');
    const row = await taskRow(task.id);
    expect([
      row.status,
      row.waiting_kind,
      row.waiting_on_principal_id,
      row.waiting_message_id,
      row.assignee_principal_id,
    ]).toEqual(['unassigned', null, null, null, null]);
  });

  it('report ends completed and the later expiry job is a no-op; cancel ends cancelled', async () => {
    const auth = await patFor();
    const done = await newTask();
    await claim(auth, done.id);
    await patReport(
      t.db,
      auth,
      {
        command_key: key(),
        task_id: done.id,
        attempt_no: 1,
        summary: 'Done',
        evidence_refs: [],
        cited_decision_revision_ids: [],
      },
      min(1),
    );
    expect((await attemptRow(done.id, 1)).outcome).toBe('completed');
    expect(await expireLease(t.db, { taskId: done.id, attemptNo: 1 }, min(10))).toBe('noop');
    const cancelled = await newTask();
    await claim(auth, cancelled.id);
    await cancelTaskCommand(t.db, r.person.actor, cancelled.id, { commandKey: key() });
    expect((await attemptRow(cancelled.id, 1)).outcome).toBe('cancelled');
    expect(await expireLease(t.db, { taskId: cancelled.id, attemptNo: 1 }, min(10))).toBe('noop');
  });

  it('S7 ruling 5: stop on an external attempt is a conflict and the attempt stays', async () => {
    const auth = await patFor();
    const task = await newTask();
    await claim(auth, task.id);
    const who = { principalId: r.person.principalId, realPrincipalId: r.person.principalId };
    expect(
      await code(withTx(t.db, (tx) => requestAttemptStop(tx, r.workspaceId, task.id, 1, who))),
    ).toBe('conflict');
    expect((await attemptRow(task.id, 1)).state).toBe('running');
  });
});

describe('carry-over: an external assignee never gets an internal attempt', () => {
  it('a failed external attempt releases the task instead of recovering', async () => {
    const auth = await patFor();
    const task = await newTask();
    await claim(auth, task.id);
    await withTx(t.db, async (tx) => {
      const locked = await lockTask(tx, r.workspaceId, task.id);
      const attempt = await tx
        .selectFrom('attempt')
        .selectAll()
        .where('task_id', '=', task.id)
        .where('attempt_no', '=', 1)
        .executeTakeFirstOrThrow();
      await finishAttempt(tx, locked, attempt, 'failed', {
        who: { principalId: r.person.principalId, realPrincipalId: r.person.principalId },
      });
    });
    expect((await taskRow(task.id)).status).toBe('unassigned');
  });

  it('resumeAutomaticRestart, handoff.resume and startInternalAttempt start nothing for it', async () => {
    const auth = await patFor();
    const task = await newTask();
    await claim(auth, task.id);
    await releaseTask(t.db, auth, { command_key: key(), task_id: task.id, attempt_no: 1 }, min(1));
    // A recovering task whose last attempt failed, assigned to the external agent.
    await t.db
      .updateTable('attempt')
      .set({ outcome: 'failed' })
      .where('task_id', '=', task.id)
      .execute();
    await t.db
      .updateTable('task')
      .set({
        status: 'recovering',
        assignee_principal_id: auth.agent.principalId,
        restart_count: 0,
      })
      .where('id', '=', task.id)
      .execute();
    const who = { principalId: r.person.principalId, realPrincipalId: r.person.principalId };
    const started = await withTx(t.db, async (tx) =>
      resumeAutomaticRestart(tx, await lockTask(tx, r.workspaceId, task.id), who),
    );
    expect(started).toBe(false);
    await resumeSkippedTask(t.db, task.id);
    expect(
      await code(
        withTx(t.db, async (tx) =>
          startInternalAttempt(tx, await lockTask(tx, r.workspaceId, task.id), who.principalId),
        ),
      ),
    ).toBe('conflict');
    // An active external task without a live attempt: the resume job starts no internal attempt.
    await t.db.updateTable('task').set({ status: 'active' }).where('id', '=', task.id).execute();
    await resumeSkippedTask(t.db, task.id);
    expect((await taskRow(task.id)).current_attempt_no).toBe(1);
    const runs = await t.db.selectFrom('run').select('id').where('task_id', '=', task.id).execute();
    expect(runs).toHaveLength(0);
  });
});
