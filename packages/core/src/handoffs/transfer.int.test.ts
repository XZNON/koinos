import type { Connector, HandoffDto } from '@koinos/contracts';
import { withTx } from '@koinos/db';
import { createTestDb, type TestDb } from '@koinos/db/testing';
import { sendRoom, taskRoom, type SendRoom, type TaskRoom } from '@koinos/testkit';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { connectorRegistry } from '../connectors/registry.js';
import { proposeSendCommand } from '../sends/actions.js';
import { approveCommand } from '../sends/approvals.js';
import { createArtifactCommand } from '../sends/artifacts.js';
import { confirmClaimCommand } from '../sends/claim.js';
import { applySendOutcomeTx } from '../sends/outcome.js';
import { dispatchTimeout } from '../sends/sweep.js';
import { ATTEMPT_END_HOOKS } from '../tasks/attempt-end-hooks.js';
import { endAttemptCompleted, finishAttempt, type AttemptOutcome } from '../tasks/attempt-end.js';
import { removeMemberCommand } from '../places/members.js';
import { createTaskCommand } from '../tasks/commands.js';
import { requestRevisionCommand } from '../tasks/review.js';
import { lockTask } from '../tasks/guard.js';
import { restartTaskCommand } from '../tasks/stop-restart.js';

import {
  acceptHandoffCommand,
  cancelHandoffCommand,
  declineHandoffCommand,
  resumeSkippedTask,
  sweepPendingTransfers,
} from './index.js';
import { offerHandoffCommand } from './offer.js';

let t: TestDb;
let n = 0;
const key = (): string => `01900000-0000-7000-8000-${(++n).toString(16).padStart(12, '0')}`;
const connectors = connectorRegistry([{ id: 'jira' } as unknown as Connector]);

beforeAll(async () => {
  t = await createTestDb();
});
afterAll(async () => {
  await t.destroy();
});

// ---- task helpers ----------------------------------------------------------------------------

async function newTask(r: TaskRoom, title = 'Verify') {
  const room = await t.db
    .selectFrom('room')
    .select('control_generation')
    .where('id', '=', r.roomId)
    .executeTakeFirstOrThrow();
  const out = await createTaskCommand(t.db, r.person.actor, r.roomId, {
    commandKey: key(),
    controlGeneration: room.control_generation,
    kind: 'work',
    title,
    brief: 'b',
    expectedResult: 'e',
    completionRequires: ['work'],
    dependsOn: [],
    assigneeId: r.devAgentId,
  });
  return out.body.id;
}
const taskRow = (id: string) =>
  t.db.selectFrom('task').selectAll().where('id', '=', id).executeTakeFirstOrThrow();
const attemptsOf = (id: string) =>
  t.db.selectFrom('attempt').selectAll().where('task_id', '=', id).orderBy('attempt_no').execute();
const handoffRow = (id: string) =>
  t.db.selectFrom('handoff').selectAll().where('id', '=', id).executeTakeFirstOrThrow();

/** Ends the task's current attempt through `finishAttempt` (the one way an attempt ends). */
const endWith = (r: TaskRoom, taskId: string, outcome: AttemptOutcome) =>
  withTx(t.db, async (tx) => {
    const task = await lockTask(tx, r.workspaceId, taskId);
    const attempt = await tx
      .selectFrom('attempt')
      .selectAll()
      .where('task_id', '=', taskId)
      .where('attempt_no', '=', task.current_attempt_no)
      .executeTakeFirstOrThrow();
    const who = { principalId: r.devAgentId, realPrincipalId: r.devAgentId };
    return finishAttempt(tx, task, attempt, outcome, {
      who,
      ...(outcome === 'completed' ? { report: { summary: 's' } } : {}),
    });
  });

async function offer(
  actor: TaskRoom['person']['actor'],
  target: { roomId: string } | { taskId: string },
  to: string,
): Promise<HandoffDto> {
  const generation =
    'taskId' in target
      ? (await taskRow(target.taskId)).ownership_generation
      : (
          await t.db
            .selectFrom('room')
            .select('ownership_generation')
            .where('id', '=', target.roomId)
            .executeTakeFirstOrThrow()
        ).ownership_generation;
  const out = await offerHandoffCommand(t.db, actor, {
    commandKey: key(),
    kind: 'transfer',
    ...target,
    toPrincipalId: to,
    expectedGeneration: generation,
  });
  return out.body;
}
const accept = (actor: TaskRoom['person']['actor'], id: string, expectedGeneration: number) =>
  acceptHandoffCommand(t.db, actor, id, { commandKey: key(), expectedGeneration });

afterEach(() => {
  ATTEMPT_END_HOOKS.splice(1); // keep this slice's own hook (the first one registered)
});

describe('INV-22 transfer during a live attempt: 202 pending_checkpoint, accepted when the attempt ends', () => {
  it.each(['completed', 'stopped'] as const)(
    'a task target settles in the transaction that ends the attempt (%s)',
    async (outcome) => {
      const r = await taskRoom(t.db);
      const taskId = await newTask(r);
      const h = await offer(r.person.actor, { taskId }, r.assignee.principalId);
      const out = await accept(r.assignee.actor, h.id, 0);
      expect(out.status).toBe(202);
      expect(out.body.state).toBe('pending_checkpoint');
      expect(out.body.waitingFor?.attempts).toEqual([{ taskId, attemptNo: 1, title: 'Verify' }]);
      expect((await taskRow(taskId)).owner_principal_id).toBe(r.person.principalId);
      await endWith(r, taskId, outcome);
      const done = await handoffRow(h.id);
      expect(done.state).toBe('accepted');
      const task = await taskRow(taskId);
      expect(task.owner_principal_id).toBe(r.assignee.principalId);
      expect(task.controller_principal_id).toBeNull();
      expect(task.ownership_generation).toBe(1);
      expect(task.control_generation).toBeGreaterThan(0);
    },
  );

  it('a room target waits for every live attempt of its tasks; a task target ignores other tasks', async () => {
    const r = await taskRoom(t.db);
    const x = await newTask(r, 'X');
    const y = await newTask(r, 'Y');
    const hTask = await offer(r.person.actor, { taskId: x }, r.assignee.principalId);
    expect((await accept(r.assignee.actor, hTask.id, 0)).status).toBe(202);
    await endWith(r, y, 'completed');
    expect((await handoffRow(hTask.id)).state).toBe('pending_checkpoint');
    await endWith(r, x, 'completed');
    expect((await handoffRow(hTask.id)).state).toBe('accepted');

    const z = await newTask(r, 'Z');
    const w = await newTask(r, 'W');
    const hRoom = await offer(r.person.actor, { roomId: r.roomId }, r.assignee.principalId);
    const out = await accept(r.assignee.actor, hRoom.id, 0);
    expect(out.status).toBe(202);
    expect(out.body.waitingFor?.attempts.map((a) => a.taskId).sort()).toEqual([z, w].sort());
    await endWith(r, z, 'completed');
    expect((await handoffRow(hRoom.id)).state).toBe('pending_checkpoint');
    await endWith(r, w, 'completed');
    expect((await handoffRow(hRoom.id)).state).toBe('accepted');
    const room = await t.db
      .selectFrom('room')
      .select(['lead_principal_id', 'ownership_generation'])
      .where('id', '=', r.roomId)
      .executeTakeFirstOrThrow();
    expect(room.lead_principal_id).toBe(r.assignee.principalId);
    expect(room.ownership_generation).toBe(1);
  });

  it('a quiet target settles at once (200) and a stale ownership generation is 409', async () => {
    const r = await taskRoom(t.db);
    const h = await offer(r.person.actor, { roomId: r.roomId }, r.assignee.principalId);
    await expect(accept(r.assignee.actor, h.id, 5)).rejects.toMatchObject({
      code: 'stale_generation',
    });
    const out = await accept(r.assignee.actor, h.id, 0);
    expect(out.status).toBe(200);
    expect(out.body.state).toBe('accepted');
  });
});

describe('freeze: a restart blocked by the pending transfer resumes once at settle', () => {
  async function pendingRoomWithLiveX() {
    const r = await taskRoom(t.db);
    const x = await newTask(r, 'X');
    const b = await newTask(r, 'B');
    const h = await offer(r.person.actor, { roomId: r.roomId }, r.assignee.principalId);
    expect((await accept(r.assignee.actor, h.id, 0)).status).toBe(202);
    return { r, x, b, h };
  }

  it('a failed attempt waits in recovering during the freeze; settle restarts it once', async () => {
    const { r, x, b, h } = await pendingRoomWithLiveX();
    await endWith(r, b, 'failed');
    expect((await taskRow(b)).status).toBe('recovering');
    expect(await attemptsOf(b)).toHaveLength(1);
    expect((await taskRow(b)).restart_count).toBe(0);
    await endWith(r, x, 'completed');
    expect((await handoffRow(h.id)).state).toBe('accepted');
    const after = await taskRow(b);
    expect(after.status).toBe('active');
    expect(after.restart_count).toBe(1);
    expect(await attemptsOf(b)).toHaveLength(2);
  });

  it('a person stop never restarts automatically at settle', async () => {
    const { r, x, b, h } = await pendingRoomWithLiveX();
    await endWith(r, b, 'stopped');
    await endWith(r, x, 'completed');
    expect((await handoffRow(h.id)).state).toBe('accepted');
    const after = await taskRow(b);
    expect(after.status).toBe('recovering');
    expect(await attemptsOf(b)).toHaveLength(1);
  });

  it('an explicit restart during pending_checkpoint is 409; cancel lifts the freeze and resumes', async () => {
    const { r, x, b, h } = await pendingRoomWithLiveX();
    await endWith(r, b, 'failed');
    await expect(
      restartTaskCommand(t.db, r.person.actor, b, {
        commandKey: key(),
        controlGeneration: (await taskRow(b)).control_generation,
      }),
    ).rejects.toMatchObject({ code: 'conflict' });
    const out = await cancelHandoffCommand(t.db, r.person.actor, h.id, { commandKey: key() });
    expect(out.body.state).toBe('cancelled');
    expect((await taskRow(b)).restart_count).toBe(1);
    expect(await attemptsOf(b)).toHaveLength(2);
    expect((await taskRow(x)).owner_principal_id).toBe(r.person.principalId);
  });

  it('decline by the recipient lifts the freeze too', async () => {
    const { r, h } = await pendingRoomWithLiveX();
    const out = await declineHandoffCommand(t.db, r.assignee.actor, h.id, { commandKey: key() });
    expect(out.body.state).toBe('declined');
  });
});

describe('a resume the settle could not do is retried by a job, exactly once', () => {
  it('another transaction holds the recovering task during settle; the handoff.resume job restarts it once', async () => {
    const r = await taskRoom(t.db);
    const x = await newTask(r, 'X');
    const b = await newTask(r, 'B');
    const h = await offer(r.person.actor, { roomId: r.roomId }, r.assignee.principalId);
    expect((await accept(r.assignee.actor, h.id, 0)).status).toBe(202);
    await endWith(r, b, 'failed');
    let release!: () => void;
    const gate = new Promise<void>((res) => (release = res));
    let locked!: () => void;
    const ready = new Promise<void>((res) => (locked = res));
    const holder = withTx(t.db, async (tx) => {
      await lockTask(tx, r.workspaceId, b);
      locked();
      await gate;
    });
    await ready;
    await endWith(r, x, 'completed');
    expect((await handoffRow(h.id)).state).toBe('accepted');
    expect(await attemptsOf(b)).toHaveLength(1);
    const jobs = await t.db
      .selectFrom('job')
      .select('id')
      .where('kind', '=', 'handoff.resume')
      .where('dedupe_key', '=', `handoff.resume:${h.id}:${b}`)
      .execute();
    expect(jobs).toHaveLength(1);
    release();
    await holder;
    await resumeSkippedTask(t.db, b);
    await resumeSkippedTask(t.db, b);
    const after = await taskRow(b);
    expect(after.restart_count).toBe(1);
    expect(after.status).toBe('active');
    expect(await attemptsOf(b)).toHaveLength(2);
  });
});

describe('freeze: a task activated during pending_checkpoint starts at settle (Q5)', () => {
  it('request-revision while frozen skips the start; settle starts the new attempt exactly once; redelivery does not repeat it', async () => {
    const r = await taskRoom(t.db);
    const x = await newTask(r, 'X');
    const b = await newTask(r, 'B');
    await t.db
      .updateTable('task')
      .set({ reviewer_principal_id: r.reviewer.principalId })
      .where('id', '=', b)
      .execute();
    await endWith(r, b, 'completed');
    expect((await taskRow(b)).status).toBe('review');
    const h = await offer(r.person.actor, { roomId: r.roomId }, r.assignee.principalId);
    expect((await accept(r.assignee.actor, h.id, 0)).status).toBe(202);
    await requestRevisionCommand(t.db, r.reviewer.actor, b, { commandKey: key() });
    expect((await taskRow(b)).status).toBe('active');
    expect(await attemptsOf(b)).toHaveLength(1);
    await endWith(r, x, 'completed');
    expect((await handoffRow(h.id)).state).toBe('accepted');
    expect(await attemptsOf(b)).toHaveLength(2);
    expect(await attemptsOf(x)).toHaveLength(1);
    await resumeSkippedTask(t.db, b);
    expect(await attemptsOf(b)).toHaveLength(2);
  });
});

describe('Q10: a recipient who loses direct access before the checkpoint ends the transfer', () => {
  it('cancels it with an event and a P1 to the offerer; the later attempt end settles nothing', async () => {
    const r = await taskRoom(t.db);
    const taskId = await newTask(r);
    const h = await offer(r.person.actor, { taskId }, r.assignee.principalId);
    expect((await accept(r.assignee.actor, h.id, 0)).status).toBe(202);
    const before = await taskRow(taskId);
    await removeMemberCommand(t.db, r.person.actor, r.roomId, r.assignee.principalId, key());
    expect((await handoffRow(h.id)).state).toBe('cancelled');
    const events = await t.db
      .selectFrom('event')
      .select('payload')
      .where('kind', '=', 'handoff.state_changed')
      .where('subject_id', '=', h.id)
      .execute();
    expect(events.map((e) => (e.payload as { to: string }).to)).toContain('cancelled');
    const notes = await t.db
      .selectFrom('notification')
      .select('principal_id')
      .where('dedupe_key', '=', `handoff.cancelled:${h.id}`)
      .execute();
    expect(notes).toEqual([{ principal_id: r.person.principalId }]);
    await endWith(r, taskId, 'completed');
    const after = await taskRow(taskId);
    expect(after.owner_principal_id).toBe(r.person.principalId);
    expect(after.ownership_generation).toBe(before.ownership_generation);
    expect(after.control_generation).toBe(before.control_generation);
    expect((await handoffRow(h.id)).state).toBe('cancelled');
  });
});

describe('boot sweep: a pending transfer whose target is already quiet settles', () => {
  it('settles once; a second sweep is a no-op', async () => {
    const r = await taskRoom(t.db);
    const taskId = await newTask(r);
    const h = await offer(r.person.actor, { taskId }, r.assignee.principalId);
    expect((await accept(r.assignee.actor, h.id, 0)).status).toBe(202);
    // The attempt ended while no hook ran (a crash between the two steps).
    await t.db
      .updateTable('attempt')
      .set({ state: 'ended', outcome: 'completed', ended_at: new Date() })
      .where('task_id', '=', taskId)
      .execute();
    expect(await sweepPendingTransfers(t.db)).toBe(0);
    expect((await handoffRow(h.id)).state).toBe('accepted');
    const first = await taskRow(taskId);
    expect(first.owner_principal_id).toBe(r.assignee.principalId);
    expect(await sweepPendingTransfers(t.db)).toBe(0);
    const second = await taskRow(taskId);
    expect(second.ownership_generation).toBe(first.ownership_generation);
    expect(second.control_generation).toBe(first.control_generation);
  });

  it('leaves a transfer whose attempt is still live', async () => {
    const r = await taskRoom(t.db);
    const taskId = await newTask(r);
    const h = await offer(r.person.actor, { taskId }, r.assignee.principalId);
    await accept(r.assignee.actor, h.id, 0);
    await sweepPendingTransfers(t.db);
    expect((await handoffRow(h.id)).state).toBe('pending_checkpoint');
  });
});

describe('INV-23 a throwing settle hook rolls the attempt end back with the settle', () => {
  it('the attempt stays live and the handoff stays pending_checkpoint', async () => {
    const r = await taskRoom(t.db);
    const taskId = await newTask(r);
    const h = await offer(r.person.actor, { taskId }, r.assignee.principalId);
    await accept(r.assignee.actor, h.id, 0);
    ATTEMPT_END_HOOKS.push(() => Promise.reject(new Error('boom')));
    await expect(
      withTx(t.db, (tx) =>
        endAttemptCompleted(tx, {
          workspaceId: r.workspaceId,
          taskId,
          attemptNo: 1,
          agentPrincipalId: r.devAgentId,
          report: { summary: 's' },
        }),
      ),
    ).rejects.toThrow('boom');
    expect((await attemptsOf(taskId))[0]?.state).not.toBe('ended');
    expect((await handoffRow(h.id)).state).toBe('pending_checkpoint');
    expect((await taskRow(taskId)).owner_principal_id).toBe(r.person.principalId);
  });
});

// ---- sends -----------------------------------------------------------------------------------

async function approvedAction(r: SendRoom, body = 'hello') {
  const artifact = (
    await createArtifactCommand(t.db, r.lead.actor, r.roomId, {
      commandKey: key(),
      controlGeneration: 0,
      title: 't',
      body,
      basedOnDecisionRevisionIds: [],
      citesPublicationIds: [],
    })
  ).body;
  const action = (
    await proposeSendCommand(t.db, r.lead.actor, connectors, artifact.id, {
      commandKey: key(),
      controlGeneration: 0,
      connector: 'jira',
      operation: 'comment.create',
      target: { issueKey: 'CKO-1' },
      audience: { issue: true },
    })
  ).body;
  const approve = async () =>
    (
      await approveCommand(t.db, r.publisher.actor, action.id, {
        commandKey: key(),
        artifactRevisionId: action.artifactRevisionId,
        target: action.target,
        audience: action.audience,
      })
    ).body;
  return { action, approve, approval: await approve() };
}
const confirm = (r: SendRoom, actionId: string, approvalId: string) =>
  confirmClaimCommand(
    t.db,
    r.publisher.actor,
    actionId,
    { commandKey: key(), approvalId },
    { hasForgeUserToken: true },
  );
const approvalRow = (id: string) =>
  t.db.selectFrom('approval').selectAll().where('id', '=', id).executeTakeFirstOrThrow();
const actionState = async (id: string) =>
  (await t.db.selectFrom('action').select('state').where('id', '=', id).executeTakeFirstOrThrow())
    .state;
const receipt = {
  commentId: 'c1',
  issueKey: 'CKO-1',
  authorAccountId: 'a',
  created: new Date().toISOString(),
  markerVerified: true,
  url: 'https://example.test/c1',
};

describe('INV-15 a transfer retires approvals even with an identical draft (D15)', () => {
  it('approve, transfer accept, retired(transfer), P1 to the publisher, confirm 409, fresh approve claims', async () => {
    const r = await sendRoom(t.db, { installation: true });
    const { action, approve, approval } = await approvedAction(r);
    const h = await offer(r.lead.actor, { roomId: r.roomId }, r.member.principalId);
    expect((await accept(r.member.actor, h.id, 0)).status).toBe(200);
    const retired = await approvalRow(approval.id);
    expect(retired.state).toBe('retired');
    expect(retired.retired_reason).toBe('transfer');
    const note = await t.db
      .selectFrom('notification')
      .selectAll()
      .where('dedupe_key', '=', `approval.retired:${approval.id}`)
      .execute();
    expect(note).toHaveLength(1);
    expect(note[0]).toMatchObject({
      principal_id: r.publisher.principalId,
      priority: 1,
      subject_kind: 'action',
      subject_id: action.id,
    });
    await expect(confirm(r, action.id, approval.id)).rejects.toMatchObject({ code: 'conflict' });
    const fresh = await approve();
    await confirm(r, action.id, fresh.id);
    expect(await actionState(action.id)).toBe('dispatching');
  });

  it.each(['posted', 'unknown'] as const)(
    'a transfer during dispatching waits for the outcome (%s); an approval given meanwhile is retired at settle',
    async (via) => {
      const r = await sendRoom(t.db, { installation: true });
      const first = await approvedAction(r, 'one');
      const second = await approvedAction(r, 'two');
      await confirm(r, first.action.id, first.approval.id);
      const h = await offer(r.lead.actor, { roomId: r.roomId }, r.member.principalId);
      const out = await accept(r.member.actor, h.id, 0);
      expect(out.status).toBe(202);
      expect(out.body.waitingFor?.dispatchingActionIds).toEqual([first.action.id]);
      expect((await approvalRow(second.approval.id)).state).toBe('active');
      if (via === 'posted') {
        await withTx(t.db, (tx) =>
          applySendOutcomeTx(tx, {
            actionId: first.action.id,
            outcome: { kind: 'confirmed', receipt },
          }),
        );
      } else {
        await dispatchTimeout(t.db, first.action.id);
      }
      expect((await handoffRow(h.id)).state).toBe('accepted');
      expect((await approvalRow(second.approval.id)).retired_reason).toBe('transfer');
      expect((await approvalRow(first.approval.id)).state).toBe('consumed');
    },
  );
});
