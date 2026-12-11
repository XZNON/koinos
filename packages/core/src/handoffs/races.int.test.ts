import type { Connector } from '@koinos/contracts';
import { withTx, type Tx } from '@koinos/db';
import { createTestDb, type TestDb } from '@koinos/db/testing';
import { roomWithMaster, sendRoom, taskRoom, type SendRoom, type TaskRoom } from '@koinos/testkit';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { postMessageCommand } from '../chat/messages.js';
import { connectorRegistry } from '../connectors/registry.js';
import '../sends/access-loss.js'; // registered before the handoff hook, as in the app (core index order)
import { proposeSendCommand } from '../sends/actions.js';
import { approveCommand } from '../sends/approvals.js';
import { createArtifactCommand } from '../sends/artifacts.js';
import { claimDispatch, confirmClaimCommand } from '../sends/claim.js';
import { removeMemberCommand } from '../places/members.js';
import { lockRoom } from '../sends/locks.js';
import { applySendOutcomeTx } from '../sends/outcome.js';
import { endAttemptCompleted } from '../tasks/attempt-end.js';
import { createTaskCommand } from '../tasks/commands.js';
import { lockTask } from '../tasks/guard.js';
import { acceptHandoffCommand, offerHandoffCommand } from './index.js';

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

/** Throws when nothing waits on a lock within the timeout (the second transaction must block). */
async function waitBlocked(timeoutMs = 5000): Promise<void> {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    const { rows } = await sql<{ n: string }>`SELECT count(*) AS n FROM pg_stat_activity
      WHERE datname = current_database() AND wait_event_type = 'Lock'`.execute(t.db);
    if (Number(rows[0]?.n) > 0) return;
    await new Promise((res) => setTimeout(res, 25));
  }
  throw new Error('the second transaction never blocked on a lock');
}

/**
 * A takes its first lock (`step1`); B starts and must block (`waitBlocked` throws otherwise); A takes
 * its next locks through the real path (`step2`) and commits. With the lock order inverted between A
 * and B, step2 closes a cycle and Postgres aborts one side with 40P01.
 */
async function choreo<B>(
  step1: (tx: Tx) => Promise<unknown>,
  step2: (tx: Tx) => Promise<unknown>,
  second: () => Promise<B>,
) {
  let go!: () => void;
  const gate = new Promise<void>((res) => (go = res));
  let started!: () => void;
  const ready = new Promise<void>((res) => (started = res));
  const a = withTx(t.db, async (tx) => {
    await step1(tx);
    started();
    await gate;
    await step2(tx);
  }).then(
    () => ({ ok: true as const }),
    (e: unknown) => ({ ok: false as const, e }),
  );
  await ready;
  const b = second().then(
    (v) => ({ ok: true as const, v }),
    (e: unknown) => ({ ok: false as const, e }),
  );
  try {
    await waitBlocked();
  } finally {
    go();
  }
  return { a: await a, b: await b };
}
const code = (e: unknown): string | undefined => (e as { code?: string } | undefined)?.code;
const noDeadlock = (r: { ok: boolean; e?: unknown }) => expect(code(r.e)).not.toBe('40P01');

// ---- fixtures --------------------------------------------------------------------------------

async function taskWithLiveAttempt(r: TaskRoom, title: string) {
  const room = await t.db
    .selectFrom('room')
    .select('control_generation')
    .where('id', '=', r.roomId)
    .executeTakeFirstOrThrow();
  return (
    await createTaskCommand(t.db, r.person.actor, r.roomId, {
      commandKey: key(),
      controlGeneration: room.control_generation,
      kind: 'work',
      title,
      brief: 'b',
      expectedResult: 'e',
      completionRequires: ['work'],
      dependsOn: [],
      assigneeId: r.devAgentId,
    })
  ).body.id;
}
const finish = (r: TaskRoom, tx: Tx, taskId: string) =>
  endAttemptCompleted(tx, {
    workspaceId: r.workspaceId,
    taskId,
    attemptNo: 1,
    agentPrincipalId: r.devAgentId,
    report: { summary: 's' },
  });
const offerRoom = (actor: TaskRoom['person']['actor'], roomId: string, to: string) =>
  offerHandoffCommand(t.db, actor, {
    commandKey: key(),
    kind: 'transfer',
    roomId,
    toPrincipalId: to,
    expectedGeneration: 0,
  }).then((o) => o.body.id);
const acceptRoom = (actor: TaskRoom['person']['actor'], id: string) =>
  acceptHandoffCommand(t.db, actor, id, { commandKey: key(), expectedGeneration: 0 });
const stateOf = async (id: string) =>
  (await t.db.selectFrom('handoff').select('state').where('id', '=', id).executeTakeFirstOrThrow())
    .state;

async function approvedAction(r: SendRoom) {
  const artifact = (
    await createArtifactCommand(t.db, r.lead.actor, r.roomId, {
      commandKey: key(),
      controlGeneration: 0,
      title: 't',
      body: 'hello',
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
  const approval = (
    await approveCommand(t.db, r.publisher.actor, action.id, {
      commandKey: key(),
      artifactRevisionId: action.artifactRevisionId,
      target: action.target,
      audience: action.audience,
    })
  ).body;
  return { action, approval };
}
const confirm = (r: SendRoom, actionId: string, approvalId: string) =>
  confirmClaimCommand(
    t.db,
    r.publisher.actor,
    actionId,
    { commandKey: key(), approvalId },
    { hasForgeUserToken: true },
  );
const receipt = {
  commentId: 'c1',
  issueKey: 'CKO-1',
  authorAccountId: 'a',
  created: new Date().toISOString(),
  markerVerified: true,
  url: 'https://example.test/c1',
};

// ---- the freeze of reply runs ------------------------------------------------------------------

describe('freeze: a mention during pending_checkpoint queues without a run', () => {
  it('the request stays queued, then its run starts when the transfer settles', async () => {
    const r = await taskRoom(t.db);
    const x = await taskWithLiveAttempt(r, 'X');
    const id = await offerRoom(r.person.actor, r.roomId, r.assignee.principalId);
    expect((await acceptRoom(r.assignee.actor, id)).status).toBe(202);
    const posted = await postMessageCommand(t.db, r.person.actor, r.roomId, {
      commandKey: key(),
      body: '@master?',
      addressedIds: [r.masterAgentId],
    });
    const requestId = posted.body.replyRequests[0]?.id ?? '';
    const runs = () =>
      t.db.selectFrom('run').select('id').where('reply_request_id', '=', requestId).execute();
    expect(await runs()).toHaveLength(0);
    await withTx(t.db, (tx) => finish(r, tx, x));
    expect(await stateOf(id)).toBe('accepted');
    expect(await runs()).toHaveLength(1);
  });

  it('unused fixture guard', () => {
    expect(roomWithMaster).toBeTypeOf('function');
  });
});

// ---- races -------------------------------------------------------------------------------------

describe('INV-22 race: transfer accept vs attempt end (room target)', () => {
  it('the attempt end holds its task first; the accept waits on the task before the room, no 40P01', async () => {
    const r = await taskRoom(t.db);
    const x = await taskWithLiveAttempt(r, 'X');
    const id = await offerRoom(r.person.actor, r.roomId, r.assignee.principalId);
    const out = await choreo(
      (tx) => lockTask(tx, r.workspaceId, x),
      (tx) => finish(r, tx, x),
      () => acceptRoom(r.assignee.actor, id),
    );
    noDeadlock(out.a);
    noDeadlock(out.b);
    expect(out.a.ok).toBe(true);
    expect(out.b.ok).toBe(true);
    expect(await stateOf(id)).toBe('accepted');
  });

  it('20 concurrent pairs: never a deadlock, never pending_checkpoint with nothing live', async () => {
    for (let i = 0; i < 20; i++) {
      const r = await taskRoom(t.db);
      const x = await taskWithLiveAttempt(r, 'X');
      const id = await offerRoom(r.person.actor, r.roomId, r.assignee.principalId);
      const settled = await Promise.allSettled(
        i % 2 === 0
          ? [acceptRoom(r.assignee.actor, id), withTx(t.db, (tx) => finish(r, tx, x))]
          : [withTx(t.db, (tx) => finish(r, tx, x)), acceptRoom(r.assignee.actor, id)],
      );
      for (const s of settled) {
        expect(s.status).toBe('fulfilled');
      }
      expect(await stateOf(id)).toBe('accepted');
    }
  }, 120_000);
});

/** The recipient becomes a room publisher with an active approval, so losing access locks the room (sends hook). */
async function publisherApproval(r: TaskRoom): Promise<void> {
  const suffix = crypto.randomUUID().slice(0, 8);
  await t.db
    .insertInto('forge_installation')
    .values({
      installation_id: `inst-${suffix}`,
      workspace_id: r.workspaceId,
      cloud_id: `cloud-${suffix}`,
      site_url: `https://site-${suffix}.atlassian.net`,
      environment_id: 'env-1',
    })
    .execute();
  await t.db
    .updateTable('principal')
    .set({ atlassian_account_id: `acct-${suffix}` })
    .where('id', '=', r.assignee.principalId)
    .execute();
  await t.db
    .updateTable('room_member')
    .set({ roles: ['publisher'] })
    .where('room_id', '=', r.roomId)
    .where('principal_id', '=', r.assignee.principalId)
    .execute();
  const artifact = (
    await createArtifactCommand(t.db, r.person.actor, r.roomId, {
      commandKey: key(),
      controlGeneration: 0,
      title: 't',
      body: 'hello',
      basedOnDecisionRevisionIds: [],
      citesPublicationIds: [],
    })
  ).body;
  const action = (
    await proposeSendCommand(t.db, r.person.actor, connectors, artifact.id, {
      commandKey: key(),
      controlGeneration: 0,
      connector: 'jira',
      operation: 'comment.create',
      target: { issueKey: 'CKO-1' },
      audience: { issue: true },
    })
  ).body;
  await approveCommand(t.db, r.assignee.actor, action.id, {
    commandKey: key(),
    artifactRevisionId: action.artifactRevisionId,
    target: action.target,
    audience: action.audience,
  });
}

describe('Q10 race: settle vs the recipient losing access (task, then room)', () => {
  it('the attempt end holds the task first; the member removal waits on the task, no 40P01; the settle wins and the removal then ends nothing', async () => {
    const r = await taskRoom(t.db);
    await publisherApproval(r);
    const x = await taskWithLiveAttempt(r, 'X');
    const id = (
      await offerHandoffCommand(t.db, r.person.actor, {
        commandKey: key(),
        kind: 'transfer',
        taskId: x,
        toPrincipalId: r.assignee.principalId,
        expectedGeneration: 0,
      })
    ).body.id;
    expect((await acceptRoom(r.assignee.actor, id)).status).toBe(202);
    const out = await choreo(
      (tx) => lockTask(tx, r.workspaceId, x),
      (tx) => finish(r, tx, x),
      () => removeMemberCommand(t.db, r.person.actor, r.roomId, r.assignee.principalId, key()),
    );
    noDeadlock(out.a);
    noDeadlock(out.b);
    expect(out.a.ok).toBe(true);
    expect(out.b.ok).toBe(true);
    expect(await stateOf(id)).toBe('accepted');
  });

  it('20 concurrent pairs: no deadlock, and exactly one of accepted or cancelled', async () => {
    // Each pair is independent, so its fixtures (about a dozen serial commands) are built in
    // batches of 4, then the batch's pairs race together (4 pairs, 8 connections).
    // Serial fixtures made the test scale with CPU load (#72); the raced operations are unchanged.
    const prepare = async () => {
      const r = await taskRoom(t.db);
      await publisherApproval(r);
      const x = await taskWithLiveAttempt(r, 'X');
      const id = (
        await offerHandoffCommand(t.db, r.person.actor, {
          commandKey: key(),
          kind: 'transfer',
          taskId: x,
          toPrincipalId: r.assignee.principalId,
          expectedGeneration: 0,
        })
      ).body.id;
      await acceptRoom(r.assignee.actor, id);
      return { r, x, id };
    };
    for (let batch = 0; batch < 5; batch++) {
      const pairs = await Promise.all([prepare(), prepare(), prepare(), prepare()]);
      await Promise.all(
        pairs.map(async ({ r, x, id }, j) => {
          const end = () => withTx(t.db, (tx) => finish(r, tx, x));
          const drop = () =>
            removeMemberCommand(t.db, r.person.actor, r.roomId, r.assignee.principalId, key());
          const both = (batch * 4 + j) % 2 === 0 ? [end(), drop()] : [drop(), end()];
          const settled = await Promise.allSettled(both);
          for (const s of settled) expect(s.status).toBe('fulfilled');
          expect(['accepted', 'cancelled']).toContain(await stateOf(id));
        }),
      );
    }
  }, 120_000);
});

describe('INV-15/INV-22 race: transfer accept vs confirm (room target)', () => {
  it('the claim holds the room first; the accept waits on the room before any approval, then sees dispatching: 202, accepted after the outcome', async () => {
    const r = await sendRoom(t.db, { installation: true });
    const { action, approval } = await approvedAction(r);
    const id = await offerRoom(r.lead.actor, r.roomId, r.member.principalId);
    const out = await choreo(
      (tx) => lockRoom(tx, r.roomId),
      (tx) => claimDispatch(tx, r.publisher.actor, action.id, approval.id),
      () => acceptRoom(r.member.actor, id),
    );
    noDeadlock(out.a);
    noDeadlock(out.b);
    expect(out.a.ok).toBe(true);
    expect(out.b.ok && out.b.v.status).toBe(202);
    expect(await stateOf(id)).toBe('pending_checkpoint');
    await withTx(t.db, (tx) =>
      applySendOutcomeTx(tx, { actionId: action.id, outcome: { kind: 'confirmed', receipt } }),
    );
    expect(await stateOf(id)).toBe('accepted');
  });

  it('20 concurrent pairs: accepted with confirm 409, or pending then accepted; never accepted while dispatching', async () => {
    for (let i = 0; i < 20; i++) {
      const r = await sendRoom(t.db, { installation: true });
      const { action, approval } = await approvedAction(r);
      const id = await offerRoom(r.lead.actor, r.roomId, r.member.principalId);
      const doAccept = () => acceptRoom(r.member.actor, id);
      const doConfirm = () =>
        confirm(r, action.id, approval.id).then(
          () => 'ok',
          (e: unknown) => code(e),
        );
      let pa: ReturnType<typeof doAccept>;
      let pc: ReturnType<typeof doConfirm>;
      if (i % 2 === 0) {
        pa = doAccept();
        pc = doConfirm();
      } else {
        pc = doConfirm();
        pa = doAccept();
      }
      const [accepted, confirmed] = await Promise.all([pa, pc]);
      const state = (
        await t.db
          .selectFrom('action')
          .select('state')
          .where('id', '=', action.id)
          .executeTakeFirstOrThrow()
      ).state;
      if (state === 'dispatching') {
        expect(confirmed).toBe('ok');
        expect(accepted.status).toBe(202);
        expect(await stateOf(id)).toBe('pending_checkpoint');
        await withTx(t.db, (tx) =>
          applySendOutcomeTx(tx, { actionId: action.id, outcome: { kind: 'confirmed', receipt } }),
        );
        expect(await stateOf(id)).toBe('accepted');
      } else {
        expect(state).toBe('proposed');
        expect(confirmed).toBe('conflict');
        expect(accepted.status).toBe(200);
        expect(await stateOf(id)).toBe('accepted');
      }
    }
  }, 120_000);
});
