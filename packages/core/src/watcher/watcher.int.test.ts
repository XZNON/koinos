import type { Connector } from '@koinos/contracts';
import { withTx, type Tx } from '@koinos/db';
import { createTestDb, type TestDb } from '@koinos/db/testing';
import { decisionRooms, type DecisionRooms } from '@koinos/testkit';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectorRegistry } from '../connectors/registry.js';
import {
  approveRevisionCommand,
  approveRevisionTx,
  closeRevisionTx,
  getDecision,
  listRoomDecisions,
  proposeDecisionCommand,
} from '../decisions/index.js';
import { proposeSendCommand } from '../sends/actions.js';
import { approveCommand, retireActiveApprovals } from '../sends/approvals.js';
import { applySendOutcomeTx, lockAction as lockOutcomeAction } from '../sends/outcome.js';
import { lockActionForWrite, lockRoom } from '../sends/locks.js';
import { proposeSendTx } from '../sends/actions.js';
import { createArtifactCommand, saveDraftCommand, saveDraftTx } from '../sends/artifacts.js';
import { postMessageCommand } from '../chat/messages.js';
import { claimRun } from '../runs/claim.js';
import { testHooks } from '../decisions/decide.js';
import { claimDispatch, confirmClaimCommand } from '../sends/claim.js';
import { getAction } from '../sends/actions.js';
import {
  backupClearCommand,
  overrideStaleCommand,
  placeHoldCommand,
  placeHoldTx,
} from '../sends/holds/commands.js';

let t: TestDb;
const connectors = connectorRegistry([{ id: 'jira' } as unknown as Connector]);
let n = 0;
const key = (): string => `01900000-0000-7000-8000-${(++n).toString(16).padStart(12, '0')}`;

beforeAll(async () => {
  t = await createTestDb();
});
afterAll(async () => {
  await t.destroy();
});

/** Proposes and approves a revision of `k` (house scope so the Frontend can cite it). */
async function decide(
  r: DecisionRooms,
  k: string,
  value: string,
  head: number,
  scope: 'room' | 'house' = 'house',
) {
  const rev = (
    await proposeDecisionCommand(t.db, r.proposer.actor, r.backendId, {
      commandKey: key(),
      key: k,
      value,
      rationale: '',
      releaseScope: scope,
      sourceMessageIds: [],
      expectedHeadRevNo: head,
    })
  ).body;
  return rev;
}
const approve = (r: DecisionRooms, revisionId: string, head: number) =>
  approveRevisionCommand(t.db, r.authority.actor, revisionId, {
    commandKey: key(),
    expectedHeadRevNo: head,
  });

async function draft(r: DecisionRooms, basedOn: string[], taskId?: string) {
  const artifact = (
    await createArtifactCommand(t.db, r.lead.actor, r.frontendId, {
      commandKey: key(),
      controlGeneration: 0,
      title: 'Release note',
      body: 'text',
      ...(taskId ? { taskId } : {}),
      basedOnDecisionRevisionIds: basedOn,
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
  return { artifact, action };
}

async function approveSend(
  r: DecisionRooms,
  action: { id: string; artifactRevisionId: string; target: never; audience: never },
) {
  return (
    await approveCommand(t.db, r.publisher.actor, action.id, {
      commandKey: key(),
      artifactRevisionId: action.artifactRevisionId,
      target: action.target,
      audience: action.audience,
    })
  ).body;
}

/** A world where v1 of `api` is approved and a draft with a proposed send cites it. */
async function world() {
  const r = await decisionRooms(t.db);
  const v1 = await decide(r, 'api', 'v1', 0);
  await approve(r, v1.id, 0);
  const d = await draft(r, [v1.id]);
  return { r, v1, ...d };
}

async function waitBlocked(): Promise<void> {
  for (let i = 0; i < 100; i++) {
    const { rows } = await sql<{ n: string }>`SELECT count(*) AS n FROM pg_stat_activity
      WHERE datname = current_database() AND wait_event_type = 'Lock'`.execute(t.db);
    if (Number(rows[0]?.n) > 0) return;
    await new Promise((res) => setTimeout(res, 50));
  }
  throw new Error('the second transaction never blocked on a lock');
}

/** `first` runs in an open transaction; `second` starts, blocks on a lock, and `first` then commits. */
async function interleave<A, B>(first: (tx: Tx) => Promise<A>, second: () => Promise<B>) {
  let release!: () => void;
  const gate = new Promise<void>((res) => (release = res));
  let started!: () => void;
  const ready = new Promise<void>((res) => (started = res));
  const a = withTx(t.db, async (tx) => {
    try {
      return await first(tx);
    } finally {
      started();
      await gate;
    }
  });
  await ready;
  const b = second().then(
    (v) => ({ ok: true as const, v }),
    (e: unknown) => ({ ok: false as const, e }),
  );
  await waitBlocked();
  release();
  return { a: await a, b: await b };
}

const holds = (actionId: string) =>
  t.db
    .selectFrom('hold')
    .selectAll()
    .where('action_id', '=', actionId)
    .orderBy('created_at')
    .execute();
const activeHolds = async (actionId: string) =>
  (await holds(actionId)).filter((h) => h.state === 'active');

describe('INV-25 only a decision_authority approves, against the expected head', () => {
  it('a member is 403, a non-reader 404, an ask_only member 404 (INV-04)', async () => {
    const r = await decisionRooms(t.db);
    const v1 = await decide(r, 'api', 'v1', 0);
    const body = { commandKey: key(), expectedHeadRevNo: 0 };
    await expect(approveRevisionCommand(t.db, r.proposer.actor, v1.id, body)).rejects.toMatchObject(
      { code: 'forbidden' },
    );
    await expect(approveRevisionCommand(t.db, r.outsider.actor, v1.id, body)).rejects.toMatchObject(
      { code: 'not_found' },
    );
    await expect(approveRevisionCommand(t.db, r.askOnly.actor, v1.id, body)).rejects.toMatchObject({
      code: 'not_found',
    });
  });

  it('an old expectedHeadRevNo is head_moved; two concurrent approvals on one head: one wins, one head_moved', async () => {
    const r = await decisionRooms(t.db);
    const v1 = await decide(r, 'api', 'v1', 0);
    await expect(approve(r, v1.id, 5)).rejects.toMatchObject({ code: 'head_moved' });
    await approve(r, v1.id, 0);
    const v2 = await decide(r, 'api', 'v2', 1);
    const v3 = await decide(r, 'api', 'v3', 1);
    const results = await Promise.allSettled([approve(r, v2.id, 1), approve(r, v3.id, 1)]);
    expect(results.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
    const lost = results.find((x) => x.status === 'rejected');
    expect(lost).toMatchObject({ reason: { code: 'head_moved' } });
    const heads = await t.db
      .selectFrom('decision_revision')
      .select('id')
      .where('decision_id', '=', v1.decisionId)
      .where('status', '=', 'approved')
      .execute();
    expect(heads).toHaveLength(1);
  });

  it('a proposal made on v1 cannot replace a v2 approved since (ruling 1)', async () => {
    const r = await decisionRooms(t.db);
    const v1 = await decide(r, 'api', 'v1', 0);
    await approve(r, v1.id, 0);
    const v2 = await decide(r, 'api', 'v2', 1);
    const other = await decide(r, 'api', 'v2b', 1);
    await approve(r, v2.id, 1);
    await expect(approve(r, other.id, 2)).rejects.toMatchObject({ code: 'conflict' });
  });

  it('replaying approve with the same commandKey runs the watcher once', async () => {
    const w = await world();
    const v2 = await decide(w.r, 'api', 'v2', 1);
    const body = { commandKey: key(), expectedHeadRevNo: 1 };
    const first = await approveRevisionCommand(t.db, w.r.authority.actor, v2.id, body);
    const again = await approveRevisionCommand(t.db, w.r.authority.actor, v2.id, body);
    expect(again.replayed).toBe(true);
    expect(first.body.id).toBe(again.body.id);
    expect(await holds(w.action.id)).toHaveLength(1);
    const notes = await t.db
      .selectFrom('notification')
      .select('dedupe_key')
      .where('principal_id', '=', w.r.lead.principalId)
      .where('dedupe_key', 'like', 'watcher:%')
      .execute();
    expect(notes).toHaveLength(1);
  });
});

describe('INV-25 the watcher', () => {
  it('approve v2 while a draft cites v1: revision stale, stale hold, approval retired (hold_placed), P1 to the creator', async () => {
    const w = await world();
    const approval = await approveSend(w.r, w.action as never);
    const v2 = await decide(w.r, 'api', 'v2', 1);
    await approve(w.r, v2.id, 1);
    const rev = await t.db
      .selectFrom('artifact_revision')
      .select('stale')
      .where('artifact_id', '=', w.artifact.id)
      .executeTakeFirstOrThrow();
    expect(rev.stale).toBe(true);
    const [hold] = await activeHolds(w.action.id);
    expect(hold).toMatchObject({ kind: 'stale', decision_revision_id: w.v1.id });
    const system = await t.db
      .selectFrom('principal')
      .select('id')
      .where('workspace_id', '=', w.r.workspaceId)
      .where('kind', '=', 'system')
      .executeTakeFirstOrThrow();
    expect(hold?.placed_by).toBe(system.id);
    const retired = await t.db
      .selectFrom('approval')
      .select(['state', 'retired_reason'])
      .where('id', '=', approval.id)
      .executeTakeFirstOrThrow();
    expect(retired).toEqual({ state: 'retired', retired_reason: 'hold_placed' });
    const note = await t.db
      .selectFrom('notification')
      .select('priority')
      .where('principal_id', '=', w.r.lead.principalId)
      .where('dedupe_key', '=', `watcher:${w.v1.id}:action:${w.action.id}`)
      .executeTakeFirstOrThrow();
    expect(note.priority).toBe(1);
    const dto = await getAction(t.db, w.r.publisher.actor, w.action.id);
    expect(dto.viewer.canApprove).toBe(false);
    expect(dto.holds[0]?.decisionRevision).toMatchObject({ key: 'api', revNo: 1, headRevNo: 2 });
  });

  it('a later save without citations keeps v1 (carried): stale, the hold stays active', async () => {
    const w = await world();
    const v2 = await decide(w.r, 'api', 'v2', 1);
    await approve(w.r, v2.id, 1);
    const saved = (
      await saveDraftCommand(t.db, w.r.lead.actor, w.artifact.id, {
        commandKey: key(),
        controlGeneration: 0,
        baseRevNo: 1,
        body: 'edited',
        basedOnDecisionRevisionIds: [],
        citesPublicationIds: [],
      })
    ).body;
    expect(saved.revision.stale).toBe(true);
    expect(await activeHolds(w.action.id)).toHaveLength(1);
  });

  it('a save declaring v2 drops carried v1, is not stale, and clears the stale hold (revision_updated)', async () => {
    const w = await world();
    const v2 = await decide(w.r, 'api', 'v2', 1);
    await approve(w.r, v2.id, 1);
    await saveDraftCommand(t.db, w.r.lead.actor, w.artifact.id, {
      commandKey: key(),
      controlGeneration: 0,
      baseRevNo: 1,
      body: 'on v2',
      basedOnDecisionRevisionIds: [v2.id],
      citesPublicationIds: [],
    });
    const head = await t.db
      .selectFrom('artifact_revision')
      .select(['stale', 'based_on_decision_revision_ids'])
      .where('artifact_id', '=', w.artifact.id)
      .where('rev_no', '=', 2)
      .executeTakeFirstOrThrow();
    expect(head.stale).toBe(false);
    expect(head.based_on_decision_revision_ids).toEqual([v2.id]);
    expect(await activeHolds(w.action.id)).toHaveLength(0);
    expect((await holds(w.action.id))[0]).toMatchObject({
      state: 'cleared',
      clear_mode: 'revision_updated',
    });
  });

  it('a task that owns the stale artifact is marked stale, reevaluated and its owner notified; a done task is untouched', async () => {
    const r = await decisionRooms(t.db);
    const v1 = await decide(r, 'api', 'v1', 0);
    await approve(r, v1.id, 0);
    const mk = (status: string) =>
      t.db
        .insertInto('task')
        .values({
          workspace_id: r.workspaceId,
          room_id: r.frontendId,
          requested_in_room_id: r.frontendId,
          output_room_id: r.frontendId,
          kind: 'work',
          title: 'T',
          brief: 'b',
          expected_result: 'e',
          created_by: r.lead.principalId,
          owner_principal_id: r.lead.principalId,
          status: status as 'active',
        })
        .returning('id')
        .executeTakeFirstOrThrow();
    const open = await mk('active');
    const done = await mk('done');
    await draft(r, [v1.id], open.id);
    await draft(r, [v1.id], done.id);
    const v2 = await decide(r, 'api', 'v2', 1);
    await approve(r, v2.id, 1);
    const rows = await t.db
      .selectFrom('task')
      .select(['id', 'stale'])
      .where('id', 'in', [open.id, done.id])
      .execute();
    expect(rows.find((x) => x.id === open.id)?.stale).toBe(true);
    expect(rows.find((x) => x.id === done.id)?.stale).toBe(false);
    const msg = await t.db
      .selectFrom('message')
      .select('body')
      .where('room_id', '=', r.frontendId)
      .where('author_principal_id', '!=', r.lead.principalId)
      .execute();
    expect(msg.map((m) => m.body).join()).toContain('Decision api changed');
    const rr = await t.db
      .selectFrom('reply_request')
      .select(['agent_principal_id', 'requested_by', 'read_only'])
      .where('room_id', '=', r.frontendId)
      .execute();
    expect(rr).toEqual([
      { agent_principal_id: r.masterAgentId, requested_by: r.lead.principalId, read_only: false },
    ]);
    const note = await t.db
      .selectFrom('notification')
      .select('priority')
      .where('dedupe_key', '=', `watcher:${v1.id}:task:${open.id}`)
      .executeTakeFirstOrThrow();
    expect(note.priority).toBe(1);
  });

  it('a released publication citing v1 becomes source_updated with P1 to the disclosure owner; a pending one is untouched', async () => {
    const r = await decisionRooms(t.db);
    const v1 = await decide(r, 'api', 'v1', 0);
    await approve(r, v1.id, 0);
    const pub = (state: 'released' | 'pending') =>
      t.db
        .insertInto('publication')
        .values({
          workspace_id: r.workspaceId,
          source_room_id: r.backendId,
          audience_room_id: r.frontendId,
          body: 'x',
          cited_decision_revision_ids: [v1.id],
          state,
          released_by: state === 'released' ? r.disclosureOwner.principalId : null,
        })
        .returning('id')
        .executeTakeFirstOrThrow();
    const released = await pub('released');
    const pending = await pub('pending');
    const v2 = await decide(r, 'api', 'v2', 1);
    await approve(r, v2.id, 1);
    const states = await t.db
      .selectFrom('publication')
      .select(['id', 'state'])
      .where('id', 'in', [released.id, pending.id])
      .execute();
    expect(states.find((x) => x.id === released.id)?.state).toBe('source_updated');
    expect(states.find((x) => x.id === pending.id)?.state).toBe('pending');
    const note = await t.db
      .selectFrom('notification')
      .select('priority')
      .where('principal_id', '=', r.disclosureOwner.principalId)
      .where('dedupe_key', '=', `watcher:${v1.id}:publication:${released.id}`)
      .executeTakeFirstOrThrow();
    expect(note.priority).toBe(1);
  });

  it('a dispatching action is not recalled: no hold, state unchanged', async () => {
    const w = await world();
    const approval = await approveSend(w.r, w.action as never);
    await withTx(t.db, (tx) => claimDispatch(tx, w.r.publisher.actor, w.action.id, approval.id));
    const v2 = await decide(w.r, 'api', 'v2', 1);
    await approve(w.r, v2.id, 1);
    expect(await holds(w.action.id)).toHaveLength(0);
    const row = await t.db
      .selectFrom('action')
      .select('state')
      .where('id', '=', w.action.id)
      .executeTakeFirstOrThrow();
    expect(row.state).toBe('dispatching');
  });
});

describe('INV-13 hold vs confirm, both orders', () => {
  async function approved() {
    const w = await world();
    const approval = await approveSend(w.r, w.action as never);
    return { ...w, approval };
  }
  const confirm = (w: Awaited<ReturnType<typeof approved>>) =>
    confirmClaimCommand(
      t.db,
      w.r.publisher.actor,
      w.action.id,
      { commandKey: key(), approvalId: w.approval.id },
      { hasForgeUserToken: true },
    );

  it('editorial hold, claim first: dispatching and no active hold', async () => {
    const w = await approved();
    const out = await interleave(
      (tx) => claimDispatch(tx, w.r.publisher.actor, w.action.id, w.approval.id),
      () =>
        placeHoldCommand(t.db, w.r.editor.actor, w.action.id, {
          commandKey: key(),
          reason: 'wait',
        }),
    );
    expect(out.b).toMatchObject({ ok: false, e: { code: 'conflict' } });
    expect(await activeHolds(w.action.id)).toHaveLength(0);
    expect((await getAction(t.db, w.r.lead.actor, w.action.id)).state).toBe('dispatching');
  });

  it('editorial hold, hold first: claim is 409, the action stays proposed with one active hold', async () => {
    const w = await approved();
    const out = await interleave(
      (tx) => placeHoldTx(tx, w.r.editor.actor, w.action.id, { reason: 'wait' }),
      () => confirm(w),
    );
    expect(out.b).toMatchObject({ ok: false, e: { code: 'conflict' } });
    expect(await activeHolds(w.action.id)).toHaveLength(1);
    expect((await getAction(t.db, w.r.lead.actor, w.action.id)).state).toBe('proposed');
  });

  it('stale hold, claim first: dispatching and no hold', async () => {
    const w = await approved();
    const v2 = await decide(w.r, 'api', 'v2', 1);
    const out = await interleave(
      (tx) => claimDispatch(tx, w.r.publisher.actor, w.action.id, w.approval.id),
      () =>
        withTx(t.db, (tx) =>
          approveRevisionTx(tx, w.r.authority.actor, v2.id, { expectedHeadRevNo: 1 }),
        ),
    );
    expect(out.b.ok).toBe(true);
    expect(await holds(w.action.id)).toHaveLength(0);
    expect((await getAction(t.db, w.r.lead.actor, w.action.id)).state).toBe('dispatching');
  });

  it('stale hold, approval first: claim is 409, one active stale hold', async () => {
    const w = await approved();
    const v2 = await decide(w.r, 'api', 'v2', 1);
    const out = await interleave(
      (tx) => approveRevisionTx(tx, w.r.authority.actor, v2.id, { expectedHeadRevNo: 1 }),
      () => confirm(w),
    );
    expect(out.b).toMatchObject({ ok: false, e: { code: 'conflict' } });
    expect(await activeHolds(w.action.id)).toHaveLength(1);
    expect((await getAction(t.db, w.r.lead.actor, w.action.id)).state).toBe('proposed');
  });
});

describe('08 §7 save and propose_send vs approve, both orders', () => {
  const save = (w: Awaited<ReturnType<typeof world>>) =>
    saveDraftCommand(t.db, w.r.lead.actor, w.artifact.id, {
      commandKey: key(),
      controlGeneration: 0,
      baseRevNo: 1,
      body: 'edited',
      basedOnDecisionRevisionIds: [],
      citesPublicationIds: [],
    });
  const expectStaleOnce = async (w: Awaited<ReturnType<typeof world>>) => {
    const head = await t.db
      .selectFrom('artifact_revision')
      .select('stale')
      .where('artifact_id', '=', w.artifact.id)
      .where('rev_no', '=', 2)
      .executeTakeFirstOrThrow();
    expect(head.stale).toBe(true);
    expect(await activeHolds(w.action.id)).toHaveLength(1);
  };

  it('approve first, save second', async () => {
    const w = await world();
    const v2 = await decide(w.r, 'api', 'v2', 1);
    const out = await interleave(
      (tx) => approveRevisionTx(tx, w.r.authority.actor, v2.id, { expectedHeadRevNo: 1 }),
      () => save(w),
    );
    expect(out.b.ok).toBe(true);
    await expectStaleOnce(w);
  });

  it('save first, approve second (interleaved: the save holds its locks, the approval waits)', async () => {
    const w = await world();
    const v2 = await decide(w.r, 'api', 'v2', 1);
    const out = await interleave(
      (tx) =>
        saveDraftTx(tx, w.r.lead.actor, w.artifact.id, {
          commandKey: key(),
          controlGeneration: 0,
          baseRevNo: 1,
          body: 'edited',
          basedOnDecisionRevisionIds: [],
          citesPublicationIds: [],
        }),
      () => approve(w.r, v2.id, 1),
    );
    expect(out.b.ok).toBe(true);
    await expectStaleOnce(w);
  });

  const propose = (r: DecisionRooms, artifactId: string) =>
    proposeSendCommand(t.db, r.lead.actor, connectors, artifactId, {
      commandKey: key(),
      controlGeneration: 0,
      connector: 'jira',
      operation: 'comment.create',
      target: { issueKey: 'CKO-2' },
      audience: { issue: true },
    });

  it('propose_send: approve first, propose second: the new action carries a stale hold', async () => {
    const w = await world();
    const v2 = await decide(w.r, 'api', 'v2', 1);
    const out = await interleave(
      (tx) => approveRevisionTx(tx, w.r.authority.actor, v2.id, { expectedHeadRevNo: 1 }),
      () => propose(w.r, w.artifact.id),
    );
    expect(out.b.ok).toBe(true);
    const actions = await t.db
      .selectFrom('action')
      .select('id')
      .where('artifact_id', '=', w.artifact.id)
      .execute();
    for (const a of actions) expect(await activeHolds(a.id)).toHaveLength(1);
    expect(actions).toHaveLength(2);
  });

  it('propose_send: propose first (open transaction), approve second: the action carries a stale hold', async () => {
    const w = await world();
    const v2 = await decide(w.r, 'api', 'v2', 1);
    let id = '';
    const out = await interleave(
      async (tx) => {
        const res = await proposeSendTx(tx, w.r.lead.actor, connectors, w.artifact.id, {
          commandKey: key(),
          controlGeneration: 0,
          connector: 'jira',
          operation: 'comment.create',
          target: { issueKey: 'CKO-4' },
          audience: { issue: true },
        });
        id = res.body.id;
      },
      () => approve(w.r, v2.id, 1),
    );
    expect(out.b.ok).toBe(true);
    expect(await activeHolds(id)).toHaveLength(1);
  });
});

/**
 * Deadlock-capable choreography: A takes its first lock (`step1`) and stays open, B starts and
 * blocks, then A takes its next locks through the real path (`step2`) and commits. With a lock
 * order inverted between A and B, step2 closes a cycle and Postgres aborts one side with 40P01.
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
  await waitBlocked();
  go();
  return { a: await a, b: await b };
}
const deadlocked = (r: { ok: boolean; e?: unknown }) =>
  (r.e as { code?: string } | undefined)?.code === '40P01';

describe('lock order: outcome, claim, member loss and decision commands (no 40P01)', () => {
  const receipt = {
    commentId: 'c1',
    issueKey: 'CKO-1',
    authorAccountId: 'a',
    created: new Date().toISOString(),
    markerVerified: true,
    url: 'https://example.test/c1',
  };

  it('outcome path (lock, then events) vs a hold: the hold waits and is 409, the outcome lands', async () => {
    const w = await world();
    const approval = await approveSend(w.r, w.action as never);
    await withTx(t.db, (tx) => claimDispatch(tx, w.r.publisher.actor, w.action.id, approval.id));
    const out = await choreo(
      // The outcome path's own first lock, so reverting its order in outcome.ts fails this test.
      (tx) => lockOutcomeAction(tx, w.action.id),
      (tx) =>
        applySendOutcomeTx(tx, { actionId: w.action.id, outcome: { kind: 'confirmed', receipt } }),
      () =>
        placeHoldCommand(t.db, w.r.editor.actor, w.action.id, { commandKey: key(), reason: 'x' }),
    );
    expect(out.a.ok).toBe(true);
    expect(out.b).toMatchObject({ ok: false, e: { code: 'conflict' } });
    expect((await getAction(t.db, w.r.lead.actor, w.action.id)).state).toBe('posted');
  });

  it('outcome path vs a writer that holds the room first: the outcome takes room then action, no deadlock', async () => {
    const w = await world();
    const approval = await approveSend(w.r, w.action as never);
    await withTx(t.db, (tx) => claimDispatch(tx, w.r.publisher.actor, w.action.id, approval.id));
    // A holds the room, B (the real outcome path) blocks on the room as its first lock, then A takes
    // the action. If the outcome path took the action first, B would hold it and this is a cycle.
    const out = await choreo(
      (tx) => lockRoom(tx, w.r.frontendId),
      (tx) => lockActionForWrite(tx, w.action.id),
      () =>
        withTx(t.db, (tx) =>
          applySendOutcomeTx(tx, {
            actionId: w.action.id,
            outcome: { kind: 'confirmed', receipt },
          }),
        ),
    );
    expect(deadlocked(out.a)).toBe(false);
    expect(deadlocked(out.b)).toBe(false);
    expect(out.a.ok && out.b.ok).toBe(true);
    expect((await getAction(t.db, w.r.lead.actor, w.action.id)).state).toBe('posted');
  });

  it('a publisher losing the role (retireActiveApprovals) vs a claim: both orders, no deadlock', async () => {
    const w = await world();
    const approval = await approveSend(w.r, w.action as never);
    const lose = (tx: Tx) =>
      retireActiveApprovals(
        tx,
        {
          workspaceId: w.r.workspaceId,
          roomIds: [w.r.frontendId],
          publisherId: w.r.publisher.principalId,
        },
        'transfer',
        { actorPrincipalId: w.r.lead.principalId, realPrincipalId: w.r.lead.principalId },
      );
    // The claim holds room and action first, then takes the approval; the member change waits.
    const one = await choreo(
      (tx) => lockActionForWrite(tx, w.action.id),
      (tx) => claimDispatch(tx, w.r.publisher.actor, w.action.id, approval.id),
      () => withTx(t.db, lose),
    );
    expect(deadlocked(one.a)).toBe(false);
    expect(deadlocked(one.b)).toBe(false);
    expect(one.a.ok && one.b.ok).toBe(true);
    expect((await getAction(t.db, w.r.lead.actor, w.action.id)).state).toBe('dispatching');
    // Member change first (a fresh action), then a confirm: the confirm waits and is 409.
    const w2 = await world();
    const approval2 = await approveSend(w2.r, w2.action as never);
    const loseTwo = (tx: Tx) =>
      retireActiveApprovals(
        tx,
        {
          workspaceId: w2.r.workspaceId,
          roomIds: [w2.r.frontendId],
          publisherId: w2.r.publisher.principalId,
        },
        'transfer',
        { actorPrincipalId: w2.r.lead.principalId, realPrincipalId: w2.r.lead.principalId },
      );
    const two = await interleave(loseTwo, () =>
      confirmClaimCommand(
        t.db,
        w2.r.publisher.actor,
        w2.action.id,
        { commandKey: key(), approvalId: approval2.id },
        { hasForgeUserToken: true },
      ),
    );
    expect(two.b).toMatchObject({ ok: false, e: { code: 'conflict' } });
  });

  it('first approve vs reject of a sibling revision of the same key: the reject waits on the room, no deadlock', async () => {
    const r = await decisionRooms(t.db);
    const v1 = await decide(r, 'api', 'v1', 0);
    const sibling = await decide(r, 'api', 'v1b', 0);
    let b: Promise<{ ok: boolean; e?: unknown }> | undefined;
    testHooks.afterScopeLock = async () => {
      testHooks.afterScopeLock = undefined;
      b = withTx(t.db, (tx) => closeRevisionTx(tx, r.authority.actor, sibling.id, 'rejected')).then(
        () => ({ ok: true }),
        (e: unknown) => ({ ok: false, e }),
      );
      await waitBlocked();
    };
    try {
      await withTx(t.db, (tx) =>
        approveRevisionTx(tx, r.authority.actor, v1.id, { expectedHeadRevNo: 0 }),
      );
    } finally {
      testHooks.afterScopeLock = undefined;
    }
    expect(await b).toEqual({ ok: true });
    const first = await decide(r, 'k2', 'a', 0);
    const out2 = await interleave(
      (tx) => approveRevisionTx(tx, r.authority.actor, first.id, { expectedHeadRevNo: 0 }),
      () => decide(r, 'k2', 'b', 0),
    );
    expect(out2.b).toMatchObject({ ok: false, e: { code: 'head_moved' } });
  });
});

describe('INV-14 holds', () => {
  it('place: editor only (403); retires the active approval (hold_placed); P1 to publishers', async () => {
    const w = await world();
    const approval = await approveSend(w.r, w.action as never);
    await expect(
      placeHoldCommand(t.db, w.r.lead.actor, w.action.id, { commandKey: key(), reason: 'x' }),
    ).rejects.toMatchObject({ code: 'forbidden' });
    await expect(
      placeHoldCommand(t.db, w.r.outsider.actor, w.action.id, { commandKey: key(), reason: 'x' }),
    ).rejects.toMatchObject({ code: 'not_found' });
    const placed = (
      await placeHoldCommand(t.db, w.r.editor.actor, w.action.id, {
        commandKey: key(),
        reason: 'wait for QA',
      })
    ).body;
    expect(placed).toMatchObject({ kind: 'editorial', state: 'active', reason: 'wait for QA' });
    const a = await t.db
      .selectFrom('approval')
      .select('retired_reason')
      .where('id', '=', approval.id)
      .executeTakeFirstOrThrow();
    expect(a.retired_reason).toBe('hold_placed');
    const note = await t.db
      .selectFrom('notification')
      .select('priority')
      .where('principal_id', '=', w.r.publisher.principalId)
      .where('dedupe_key', '=', `hold.placed:${placed.id}`)
      .executeTakeFirstOrThrow();
    expect(note.priority).toBe(1);
  });

  it('mark_ready: the placer who holds editor; another editor or a non-editor is 403', async () => {
    const w = await world();
    const h = (
      await placeHoldCommand(t.db, w.r.editor.actor, w.action.id, {
        commandKey: key(),
        reason: 'x',
      })
    ).body;
    const markReady = (actor: DecisionRooms['editor']['actor']) =>
      import('../sends/holds/commands.js').then((m) =>
        m.markReadyCommand(t.db, actor, h.id, { commandKey: key() }),
      );
    await expect(markReady(w.r.lead.actor)).rejects.toMatchObject({ code: 'forbidden' });
    const cleared = (await markReady(w.r.editor.actor)).body;
    expect(cleared).toMatchObject({ state: 'cleared', clearMode: 'mark_ready' });
  });

  it('backup clear needs a reason; with one the action stays proposed, and the same person approves and claims (D14)', async () => {
    const w = await world();
    const h = (
      await placeHoldCommand(t.db, w.r.editor.actor, w.action.id, {
        commandKey: key(),
        reason: 'x',
      })
    ).body;
    await expect(
      backupClearCommand(t.db, w.r.backup.actor, h.id, { commandKey: key(), reason: '   ' }),
    ).rejects.toMatchObject({ code: 'validation_failed' });
    await expect(
      backupClearCommand(t.db, w.r.publisher.actor, h.id, { commandKey: key(), reason: 'ok' }),
    ).rejects.toMatchObject({ code: 'forbidden' });
    const cleared = (
      await backupClearCommand(t.db, w.r.backup.actor, h.id, {
        commandKey: key(),
        reason: 'editor away',
      })
    ).body;
    expect(cleared).toMatchObject({
      state: 'cleared',
      clearMode: 'backup_clear',
      clearReason: 'editor away',
    });
    expect((await getAction(t.db, w.r.lead.actor, w.action.id)).state).toBe('proposed');
    const approval = (
      await approveCommand(t.db, w.r.backup.actor, w.action.id, {
        commandKey: key(),
        artifactRevisionId: w.action.artifactRevisionId,
        target: w.action.target,
        audience: w.action.audience,
      })
    ).body;
    const claimed = await confirmClaimCommand(
      t.db,
      w.r.backup.actor,
      w.action.id,
      { commandKey: key(), approvalId: approval.id },
      { hasForgeUserToken: true },
    );
    expect(claimed.body.state).toBe('dispatching');
  });

  it('override_stale needs a reason and the role; clearing records stale_override and is not re-placed (ruling 5)', async () => {
    const w = await world();
    const v2 = await decide(w.r, 'api', 'v2', 1);
    await approve(w.r, v2.id, 1);
    const [hold] = await activeHolds(w.action.id);
    if (!hold) throw new Error('no hold');
    await expect(
      overrideStaleCommand(t.db, w.r.overrider.actor, hold.id, { commandKey: key(), reason: ' ' }),
    ).rejects.toMatchObject({ code: 'validation_failed' });
    await expect(
      overrideStaleCommand(t.db, w.r.editor.actor, hold.id, { commandKey: key(), reason: 'fine' }),
    ).rejects.toMatchObject({ code: 'forbidden' });
    const cleared = (
      await overrideStaleCommand(t.db, w.r.overrider.actor, hold.id, {
        commandKey: key(),
        reason: 'minor',
      })
    ).body;
    expect(cleared).toMatchObject({ state: 'cleared', clearMode: 'stale_override' });
    await saveDraftCommand(t.db, w.r.lead.actor, w.artifact.id, {
      commandKey: key(),
      controlGeneration: 0,
      baseRevNo: 1,
      body: 'again',
      basedOnDecisionRevisionIds: [],
      citesPublicationIds: [],
    });
    expect(await activeHolds(w.action.id)).toHaveLength(0);
  });
});

describe('INV-25 no deadlock when a dependent appears after the scope read', () => {
  it('the approval retries from the top and holds the late dependent too', async () => {
    const w = await world();
    const room3 = await t.db
      .insertInto('room')
      .values({
        workspace_id: w.r.workspaceId,
        house_id: w.r.houseId,
        kind: 'room',
        name: 'Docs',
        lead_principal_id: w.r.lead.principalId,
        controller_principal_id: w.r.lead.principalId,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    await t.db
      .insertInto('room_member')
      .values({
        workspace_id: w.r.workspaceId,
        room_id: room3.id,
        principal_id: w.r.lead.principalId,
        access: 'direct',
        roles: [],
        added_by: w.r.lead.principalId,
      })
      .execute();
    let late: string | undefined;
    let calls = 0;
    testHooks.afterScopeLock = async () => {
      if (calls++ > 0) return;
      const artifact = (
        await createArtifactCommand(t.db, w.r.lead.actor, room3.id, {
          commandKey: key(),
          controlGeneration: 0,
          title: 'Late',
          body: 'x',
          basedOnDecisionRevisionIds: [w.v1.id],
          citesPublicationIds: [],
        })
      ).body;
      late = (
        await proposeSendCommand(t.db, w.r.lead.actor, connectors, artifact.id, {
          commandKey: key(),
          controlGeneration: 0,
          connector: 'jira',
          operation: 'comment.create',
          target: { issueKey: 'CKO-3' },
          audience: { issue: true },
        })
      ).body.id;
    };
    try {
      const v2 = await decide(w.r, 'api', 'v2', 1);
      await approve(w.r, v2.id, 1);
    } finally {
      testHooks.afterScopeLock = undefined;
    }
    expect(calls).toBe(2);
    expect(await activeHolds(w.action.id)).toHaveLength(1);
    expect(await activeHolds(late ?? '')).toHaveLength(1);
  });
});

describe('INV-25 manifests', () => {
  async function mentionMaster(r: DecisionRooms) {
    const out = await postMessageCommand(t.db, r.lead.actor, r.frontendId, {
      commandKey: key(),
      body: 'status?',
      addressedIds: [r.masterAgentId],
    });
    const run = await t.db
      .selectFrom('run')
      .select('id')
      .where('reply_request_id', '=', out.body.replyRequests[0]?.id ?? '')
      .executeTakeFirstOrThrow();
    const claimed = await claimRun(t.db, run.id);
    if (claimed.status !== 'claimed') throw new Error(claimed.status);
    const m = await t.db
      .selectFrom('manifest')
      .select('decision_revision_ids')
      .where('run_id', '=', run.id)
      .executeTakeFirstOrThrow();
    return { manifest: m.decision_revision_ids, context: claimed.context };
  }

  it('after approving v2 the next run manifest has v2 and not v1', async () => {
    const r = await decisionRooms(t.db);
    const v1 = await decide(r, 'api', 'ALPHA-ONE', 0);
    await approve(r, v1.id, 0);
    const before = await mentionMaster(r);
    expect(before.manifest).toEqual([v1.id]);
    const v2 = await decide(r, 'api', 'ALPHA-TWO', 1);
    await approve(r, v2.id, 1);
    // The earlier run is still live for the master; end it so the next request starts.
    await t.db
      .updateTable('run')
      .set({ state: 'failed', token_revoked_at: new Date() })
      .where('agent_principal_id', '=', r.masterAgentId)
      .execute();
    await t.db
      .updateTable('reply_request')
      .set({ state: 'failed' })
      .where('state', 'in', ['running'])
      .execute();
    const after = await mentionMaster(r);
    expect(after.manifest).toEqual([v2.id]);
    expect(after.context).toContain('ALPHA-TWO');
    expect(after.context).not.toContain('ALPHA-ONE');
  });

  it('an open task whose latest run manifest holds v1 is stale; a done task with the same manifest is not', async () => {
    const r = await decisionRooms(t.db);
    const v1 = await decide(r, 'api', 'v1', 0);
    await approve(r, v1.id, 0);
    const def = await t.db
      .selectFrom('agent_definition')
      .select('id')
      .where('principal_id', '=', r.masterAgentId)
      .executeTakeFirstOrThrow();
    const mk = async (status: 'active' | 'done') => {
      const task = await t.db
        .insertInto('task')
        .values({
          workspace_id: r.workspaceId,
          room_id: r.frontendId,
          requested_in_room_id: r.frontendId,
          output_room_id: r.frontendId,
          kind: 'work',
          title: 'T',
          brief: 'b',
          expected_result: 'e',
          created_by: r.lead.principalId,
          owner_principal_id: r.lead.principalId,
          status,
          current_attempt_no: 1,
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      await t.db
        .insertInto('attempt')
        .values({
          task_id: task.id,
          attempt_no: 1,
          workspace_id: r.workspaceId,
          executor_principal_id: r.masterAgentId,
          executor_kind: 'internal',
          state: 'ended',
          outcome: 'completed',
        })
        .execute();
      const run = await t.db
        .insertInto('run')
        .values({
          workspace_id: r.workspaceId,
          room_id: r.frontendId,
          agent_principal_id: r.masterAgentId,
          agent_definition_id: def.id,
          task_id: task.id,
          attempt_no: 1,
          acting_for_principal_id: r.lead.principalId,
          audience_room_id: r.frontendId,
          budget_microusd: '1000',
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      await t.db
        .insertInto('manifest')
        .values({
          run_id: run.id,
          workspace_id: r.workspaceId,
          audience_principal_ids: [r.lead.principalId],
          sources: JSON.stringify([]),
          decision_revision_ids: [v1.id],
          digest: Buffer.from('d'),
          token_budget: 1000,
        })
        .execute();
      return task.id;
    };
    const open = await mk('active');
    const done = await mk('done');
    const v2 = await decide(r, 'api', 'v2', 1);
    await approve(r, v2.id, 1);
    const rows = await t.db
      .selectFrom('task')
      .select(['id', 'stale'])
      .where('id', 'in', [open, done])
      .execute();
    expect(rows.find((x) => x.id === open)?.stale).toBe(true);
    expect(rows.find((x) => x.id === done)?.stale).toBe(false);
  });
});

describe('ruling 4 declared revisions', () => {
  it('a declared proposed revision is not_found; an approved one is readable', async () => {
    const r = await decisionRooms(t.db);
    const v1 = await decide(r, 'api', 'v1', 0);
    await expect(draft(r, [v1.id])).rejects.toMatchObject({ code: 'not_found' });
    await approve(r, v1.id, 0);
    await expect(draft(r, [v1.id])).resolves.toBeDefined();
  });
});

describe('decision readers (I-1)', () => {
  it('the room list includes house-scope heads; a House-only grant holder reads a head but not proposals; a room-scope decision is 404', async () => {
    const r = await decisionRooms(t.db);
    const house = await decide(r, 'api', 'v1', 0);
    await approve(r, house.id, 0);
    const proposal = await decide(r, 'api', 'v2', 1);
    const roomScope = await decide(r, 'internal', 'x', 0, 'room');
    const list = await listRoomDecisions(t.db, r.lead.actor, r.frontendId);
    expect(list.map((d) => d.key)).toEqual(['api']);
    const seen = await getDecision(t.db, r.houseOnly.actor, house.decisionId);
    expect(seen.revisions.map((v) => v.status)).toEqual(['approved']);
    expect(seen.revisions.map((v) => v.id)).not.toContain(proposal.id);
    await expect(getDecision(t.db, r.houseOnly.actor, roomScope.decisionId)).rejects.toMatchObject({
      code: 'not_found',
    });
    await expect(getDecision(t.db, r.outsider.actor, house.decisionId)).rejects.toMatchObject({
      code: 'not_found',
    });
    expect((await getDecision(t.db, r.proposer.actor, house.decisionId)).revisions).toHaveLength(2);
  });
});
