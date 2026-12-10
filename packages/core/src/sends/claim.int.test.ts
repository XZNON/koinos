import type { Connector } from '@koinos/contracts';
import { withTx } from '@koinos/db';
import { createTestDb, type TestDb } from '@koinos/db/testing';
import { sendRoom, type SendRoom } from '@koinos/testkit';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectorRegistry } from '../connectors/registry.js';
import { proposeSendCommand } from './actions.js';
import { approveCommand, retireActiveApprovals } from './approvals.js';
import { createArtifactCommand, saveDraftCommand } from './artifacts.js';
import { claimDispatch, confirmClaimCommand } from './claim.js';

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
  const approval = (
    await approveCommand(t.db, r.publisher.actor, action.id, {
      commandKey: key(),
      artifactRevisionId: action.artifactRevisionId,
      target: action.target,
      audience: action.audience,
    })
  ).body;
  return { artifact, action, approval };
}

const confirm = (r: SendRoom, actionId: string, approvalId: string) =>
  confirmClaimCommand(
    t.db,
    r.publisher.actor,
    actionId,
    { commandKey: key(), approvalId },
    { hasForgeUserToken: true },
  );

describe('INV-13 the dispatch claim', () => {
  it('20 concurrent confirms: exactly one claim, one consumed approval, one timeout job at claimed_at + 60 s', async () => {
    const r = await sendRoom(t.db, { installation: true });
    const { action, approval } = await approvedAction(r);
    const results = await Promise.allSettled(
      Array.from({ length: 20 }, () => confirm(r, action.id, approval.id)),
    );
    expect(results.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
    for (const x of results.filter((y) => y.status === 'rejected')) {
      expect(x.reason).toMatchObject({ code: 'conflict' });
    }
    const row = await t.db
      .selectFrom('action')
      .selectAll()
      .where('id', '=', action.id)
      .executeTakeFirstOrThrow();
    expect(row.state).toBe('dispatching');
    expect(row.claimed_by).toBe(r.publisher.principalId);
    const approvals = await t.db
      .selectFrom('approval')
      .select('state')
      .where('action_id', '=', action.id)
      .execute();
    expect(approvals).toEqual([{ state: 'consumed' }]);
    const jobs = await t.db
      .selectFrom('job')
      .selectAll()
      .where('dedupe_key', '=', `action.dispatch_timeout:${action.id}`)
      .execute();
    expect(jobs).toHaveLength(1);
    expect(jobs[0]?.lane).toBe('web');
    expect((jobs[0]?.run_at.getTime() ?? 0) - (row.claimed_at?.getTime() ?? 0)).toBe(60_000);
    expect(jobs[0]?.payload).toEqual({ action_id: action.id });
  });

  it('a committed active hold blocks the claim and changes nothing', async () => {
    const r = await sendRoom(t.db, { installation: true });
    const { action, approval } = await approvedAction(r);
    await t.db
      .insertInto('hold')
      .values({
        workspace_id: r.workspaceId,
        action_id: action.id,
        kind: 'editorial',
        reason: 'wait',
        placed_by: r.editor.principalId,
      })
      .execute();
    await expect(confirm(r, action.id, approval.id)).rejects.toMatchObject({ code: 'conflict' });
    const row = await t.db
      .selectFrom('action')
      .select('state')
      .where('id', '=', action.id)
      .executeTakeFirstOrThrow();
    expect(row.state).toBe('proposed');
    const a = await t.db
      .selectFrom('approval')
      .select('state')
      .where('id', '=', approval.id)
      .executeTakeFirstOrThrow();
    expect(a.state).toBe('active');
    expect(
      await t.db.selectFrom('job').select('id').where('workspace_id', '=', r.workspaceId).execute(),
    ).toHaveLength(0);
  });

  it("another publisher's approval, or a retired one, cannot be claimed", async () => {
    const r = await sendRoom(t.db, { installation: true });
    const { action, approval } = await approvedAction(r);
    await t.db
      .updateTable('room_member')
      .set({ roles: ['publisher'] })
      .where('principal_id', '=', r.editor.principalId)
      .execute();
    await expect(
      withTx(t.db, (tx) => claimDispatch(tx, r.editor.actor, action.id, approval.id)),
    ).rejects.toMatchObject({ code: 'conflict' });
    await saveDraftCommand(t.db, r.lead.actor, action.artifactId, {
      commandKey: key(),
      controlGeneration: 0,
      baseRevNo: 1,
      body: 'changed',
      basedOnDecisionRevisionIds: [],
      citesPublicationIds: [],
    });
    await expect(confirm(r, action.id, approval.id)).rejects.toMatchObject({ code: 'conflict' });
  });

  it('a publisher who lost the role cannot claim even a stale-active approval', async () => {
    const r = await sendRoom(t.db, { installation: true });
    const { action, approval } = await approvedAction(r);
    await t.db
      .updateTable('room_member')
      .set({ roles: [] })
      .where('principal_id', '=', r.publisher.principalId)
      .execute();
    await expect(
      withTx(t.db, (tx) => claimDispatch(tx, r.publisher.actor, action.id, approval.id)),
    ).rejects.toMatchObject({ code: 'conflict' });
  });
});

describe('DN-4 error order', () => {
  it('a confirm without a Forge user token is forge_invocation_required after 404 and 403, before any claim', async () => {
    const r = await sendRoom(t.db, { installation: true });
    const { action, approval } = await approvedAction(r);
    const body = { commandKey: key(), approvalId: approval.id };
    const no = { hasForgeUserToken: false };
    await expect(
      confirmClaimCommand(t.db, r.publisher.actor, action.id, body, no),
    ).rejects.toMatchObject({ code: 'forge_invocation_required' });
    await expect(
      confirmClaimCommand(t.db, r.editor.actor, action.id, body, no),
    ).rejects.toMatchObject({ code: 'forbidden' });
    await expect(
      confirmClaimCommand(t.db, r.askOnly.actor, action.id, body, no),
    ).rejects.toMatchObject({ code: 'not_found' });
    const row = await t.db
      .selectFrom('action')
      .select('state')
      .where('id', '=', action.id)
      .executeTakeFirstOrThrow();
    expect(row.state).toBe('proposed');
    expect(
      await t.db.selectFrom('job').select('id').where('workspace_id', '=', r.workspaceId).execute(),
    ).toHaveLength(0);
  });
});

describe('08 §7 stale flag', () => {
  it('a save on a based_on revision superseded by a committed approval is stale', async () => {
    const r = await sendRoom(t.db, { installation: true });
    const decision = await t.db
      .insertInto('decision')
      .values({ workspace_id: r.workspaceId, room_id: r.roomId, key: 'k', head_rev_no: 1 })
      .returning('id')
      .executeTakeFirstOrThrow();
    const rev1 = await t.db
      .insertInto('decision_revision')
      .values({
        decision_id: decision.id,
        rev_no: 1,
        value: 'v1',
        status: 'approved',
        proposed_by: r.lead.principalId,
        decided_by: r.lead.principalId,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    const rev2 = await t.db
      .insertInto('decision_revision')
      .values({
        decision_id: decision.id,
        rev_no: 2,
        value: 'v2',
        status: 'proposed',
        proposed_by: r.lead.principalId,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    const create = (body: string) =>
      createArtifactCommand(t.db, r.lead.actor, r.roomId, {
        commandKey: key(),
        controlGeneration: 0,
        title: 't',
        body,
        basedOnDecisionRevisionIds: [rev1.id],
        citesPublicationIds: [],
      });
    expect((await create('fresh')).body.revision.stale).toBe(false);

    // Tx A holds the decision FOR UPDATE and supersedes rev1; the save waits for it (lock order).
    let release = (): void => undefined;
    const gate = new Promise<void>((res) => (release = res));
    const a = withTx(t.db, async (tx) => {
      await sql`SELECT id FROM decision WHERE id = ${decision.id} FOR UPDATE`.execute(tx);
      await tx
        .updateTable('decision_revision')
        .set({ status: 'superseded' })
        .where('id', '=', rev1.id)
        .execute();
      await tx
        .updateTable('decision_revision')
        .set({ status: 'approved', decided_by: r.lead.principalId })
        .where('id', '=', rev2.id)
        .execute();
      await gate;
    });
    await new Promise((res) => setTimeout(res, 100));
    let saved = false;
    const b = create('during approval').then((x) => {
      saved = true;
      return x;
    });
    await new Promise((res) => setTimeout(res, 300));
    expect(saved).toBe(false);
    release();
    await a;
    expect((await b).body.revision.stale).toBe(true);
  });
});

describe('D15 transfer seam', () => {
  it('retireActiveApprovals(transfer) leaves every pending send needing a fresh approval', async () => {
    const r = await sendRoom(t.db, { installation: true });
    const one = await approvedAction(r);
    const two = await approvedAction(r);
    const by = { actorPrincipalId: r.lead.principalId, realPrincipalId: r.lead.principalId };
    const retired = await withTx(t.db, (tx) =>
      retireActiveApprovals(
        tx,
        { workspaceId: r.workspaceId, roomIds: [r.roomId] },
        'transfer',
        by,
      ),
    );
    expect(retired.map((x) => x.id).sort()).toEqual([one.approval.id, two.approval.id].sort());
    await expect(confirm(r, one.action.id, one.approval.id)).rejects.toMatchObject({
      code: 'conflict',
    });
    const fresh = await approveCommand(t.db, r.publisher.actor, one.action.id, {
      commandKey: key(),
      artifactRevisionId: one.action.artifactRevisionId,
      target: one.action.target,
      audience: one.action.audience,
    });
    expect(fresh.status).toBe(201);
  });
});
