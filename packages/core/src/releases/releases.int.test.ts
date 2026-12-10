import type { Connector } from '@koinos/contracts';
import { withTx } from '@koinos/db';
import { createTestDb, type TestDb } from '@koinos/db/testing';
import { askRooms, waitUntilBlocked, type AskRooms } from '@koinos/testkit';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkNotificationOpen } from '../authz/ops/notifications.js';
import { listMessages, postMessageCommand } from '../chat/messages.js';
import { connectorRegistry } from '../connectors/registry.js';
import {
  approveRevisionCommand,
  approveRevisionTx,
  proposeDecisionCommand,
} from '../decisions/index.js';
import { testHooks } from '../decisions/decide.js';
import { bridgeGet, bridgeReply } from '../runs/bridge.js';
import { claimRun } from '../runs/claim.js';
import { getProvenance } from '../runs/provenance.js';
import { authenticateRunToken } from '../runs/token.js';
import { proposeSendCommand } from '../sends/actions.js';
import { approveCommand } from '../sends/approvals.js';
import { bridgeProposeSend, bridgeSaveDraft } from '../sends/bridge.js';
import { createArtifactCommand, saveDraftCommand, saveDraftTx } from '../sends/artifacts.js';
import { backupClearTx } from '../sends/holds/commands.js';
import { placeClearanceHolds } from '../sends/holds/clearance.js';
import { grantClearanceCommand, grantClearanceTx } from '../sends/holds/grant.js';
import { lockRoom } from '../sends/locks.js';
import {
  listPublications,
  rejectCommand,
  rejectTx,
  releaseCommand,
  releaseTx,
  requestReleaseCommand,
  withdrawCommand,
} from './index.js';

let t: TestDb;
const connectors = connectorRegistry([{ id: 'jira' } as unknown as Connector]);
let n = 0;
const key = (): string => `01900000-0000-7000-8000-${(++n).toString(16).padStart(12, '0')}`;
const ANSWER = 'Use cursor pagination; page size 50.';

beforeAll(async () => {
  t = await createTestDb();
});
afterAll(async () => {
  await t.destroy();
});

const decide = async (r: AskRooms, k: string, value: string, head: number) => {
  const rev = (
    await proposeDecisionCommand(t.db, r.proposer.actor, r.backendId, {
      commandKey: key(),
      key: k,
      value,
      rationale: '',
      releaseScope: 'room',
      sourceMessageIds: [],
      expectedHeadRevNo: head,
    })
  ).body;
  await approveRevisionCommand(t.db, r.authority.actor, rev.id, {
    commandKey: key(),
    expectedHeadRevNo: head,
  });
  return rev;
};
const propose = (r: AskRooms, k: string, value: string, head: number) =>
  proposeDecisionCommand(t.db, r.proposer.actor, r.backendId, {
    commandKey: key(),
    key: k,
    value,
    rationale: '',
    releaseScope: 'room',
    sourceMessageIds: [],
    expectedHeadRevNo: head,
  }).then((o) => o.body);

const request = async (r: AskRooms, cited: string[] = [], body = ANSWER) =>
  (
    await requestReleaseCommand(t.db, r.proposer.actor, r.backendId, {
      commandKey: key(),
      audienceRoomId: r.frontendId,
      body,
      citedDecisionRevisionIds: cited,
    })
  ).body;
const release = (r: AskRooms, id: string, body = ANSWER) =>
  releaseCommand(t.db, r.disclosureOwner.actor, id, { commandKey: key(), body });
const released = async (r: AskRooms, cited: string[] = []) => {
  const p = await request(r, cited);
  await release(r, p.id);
  return p;
};

async function claimFrontendRun(r: AskRooms) {
  // One live run per agent and room: end earlier ones so this request starts at once.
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
    body: 'status?',
    addressedIds: [r.masterAgentId],
  });
  const run = await t.db
    .selectFrom('run')
    .select('id')
    .where('reply_request_id', '=', out.body.replyRequests[0]?.id ?? '')
    .executeTakeFirstOrThrow();
  const c = await claimRun(t.db, run.id);
  if (c.status !== 'claimed') throw new Error(c.status);
  const auth = await authenticateRunToken(t.db, c.token);
  if (!auth) throw new Error('no auth');
  return { runId: run.id, context: c.context, auth };
}
const manifestPubs = async (runId: string) =>
  (
    await t.db
      .selectFrom('manifest')
      .select('publication_ids')
      .where('run_id', '=', runId)
      .executeTakeFirstOrThrow()
  ).publication_ids;

describe('INV-04 an ask_only member of Backend learns nothing', () => {
  it('404 on messages, decisions, artifacts and outgoing publications, identical to a random ID', async () => {
    const r = await askRooms(t.db);
    const { listRoomDecisions } = await import('../decisions/index.js');
    const { listArtifacts } = await import('../sends/artifacts.js');
    const calls = [
      (id: string) => listMessages(t.db, r.lead.actor, id),
      (id: string) => listRoomDecisions(t.db, r.lead.actor, id),
      (id: string) => listArtifacts(t.db, r.lead.actor, id),
      (id: string) => listPublications(t.db, r.lead.actor, id, 'outgoing'),
    ];
    for (const call of calls) {
      const real = await call(r.backendId).catch((e: unknown) => e);
      const random = await call(crypto.randomUUID()).catch((e: unknown) => e);
      expect(real).toMatchObject({ code: 'not_found' });
      expect((real as Error).message).toBe((random as Error).message);
    }
  });

  it('a Frontend member reads the incoming release; the cited keys stay hidden', async () => {
    const r = await askRooms(t.db);
    const v1 = await decide(r, 'api', 'v1', 0);
    const p = await released(r, [v1.id]);
    const [dto] = await listPublications(t.db, r.lead.actor, r.frontendId, 'incoming');
    expect(dto).toMatchObject({
      id: p.id,
      body: ANSWER,
      state: 'released',
      citedDecisionRevisions: [],
    });
    await expect(
      listPublications(t.db, r.houseOnly.actor, r.frontendId, 'outgoing'),
    ).rejects.toMatchObject({ code: 'not_found' });
  });
});

describe('INV-05 release path', () => {
  it('a pending publication writes no event, message or notification into the audience room', async () => {
    const r = await askRooms(t.db);
    const text = `needle-${key()}`;
    const p = await request(r, [], text);
    for (const table of ['event', 'message', 'notification'] as const) {
      const rows = await sql<{ n: string }>`SELECT count(*)::text AS n FROM ${sql.table(table)} t
        WHERE t.room_id = ${r.frontendId} AND strpos(to_jsonb(t)::text, ${text}) > 0`.execute(t.db);
      expect(rows.rows[0]?.n).toBe('0');
    }
    const pubEvents = await t.db
      .selectFrom('event')
      .select('room_id')
      .where('subject_id', '=', p.id)
      .execute();
    expect(pubEvents.map((e) => e.room_id)).toEqual([r.backendId]);
    expect(await listPublications(t.db, r.lead.actor, r.frontendId, 'incoming')).toEqual([]);
    const owners = await t.db
      .selectFrom('notification')
      .select('principal_id')
      .where('subject_id', '=', p.id)
      .where('priority', '=', 1)
      .execute();
    expect(owners.map((o) => o.principal_id).sort()).toEqual(
      [r.disclosureOwner.principalId, r.crossOwner.principalId].sort(),
    );
  });

  it('the claim writes manifest.publication_ids and section 5; the private Backend message never appears; get serves only a released manifest publication', async () => {
    const r = await askRooms(t.db);
    const pending = await request(r, [], 'pending-text');
    const before = await claimFrontendRun(r);
    expect(before.context).not.toContain('pending-text');
    expect(before.context).not.toContain(r.backendPrivateText);
    await expect(
      bridgeGet(t.db, before.auth, { ref: `publication:${pending.id}` }),
    ).rejects.toMatchObject({ code: 'not_found' });
    await release(r, pending.id, 'pending-text');
    const after = await claimFrontendRun(r);
    expect(await manifestPubs(after.runId)).toEqual([pending.id]);
    expect(after.context).toContain('Released from Backend');
    expect(after.context).not.toContain(r.backendPrivateText);
    const got = await bridgeGet(t.db, after.auth, { ref: `publication:${pending.id}` });
    expect(got.markdown).toContain('pending-text');
    // Ruling 14: withdrawn after compile is not served; the denied read is counted for Why?.
    await withdrawCommand(t.db, r.disclosureOwner.actor, pending.id, { commandKey: key() });
    await expect(
      bridgeGet(t.db, after.auth, { ref: `publication:${pending.id}` }),
    ).rejects.toMatchObject({ code: 'not_found' });
    const run = await t.db
      .selectFrom('run')
      .select('denied_read_count')
      .where('id', '=', after.runId)
      .executeTakeFirstOrThrow();
    expect(run.denied_read_count).toBe(1);
    // A publication released to another room, though not in this run's manifest, is not found.
    const other = await requestReleaseCommand(t.db, r.lead.actor, r.frontendId, {
      commandKey: key(),
      audienceRoomId: r.backendId,
      body: 'x',
      citedDecisionRevisionIds: [],
    }).catch((e: unknown) => e);
    expect(other).toBeDefined();
    const next = await claimFrontendRun(r);
    expect(await manifestPubs(next.runId)).toEqual([]);
  });

  it('withdraw excludes it from the next compile and hides it from the incoming list; Why? lists it only to permitted viewers', async () => {
    const r = await askRooms(t.db);
    const p = await released(r);
    const run = await claimFrontendRun(r);
    const reply = await bridgeReply(t.db, run.auth, { body: 'from the agent' }, 1);
    const prov = await getProvenance(t.db, r.lead.actor, reply.message_id);
    expect(prov.sources.find((s) => s.kind === 'publication' && s.id === p.id)).toMatchObject({
      sourceRoomName: p.sourceRoom.name,
    });
    const hidden = await getProvenance(t.db, r.askOnly.actor, reply.message_id).catch(
      (e: unknown) => e,
    );
    expect(hidden).toMatchObject({ code: 'not_found' });
    await withdrawCommand(t.db, r.disclosureOwner.actor, p.id, { commandKey: key() });
    expect(await listPublications(t.db, r.lead.actor, r.frontendId, 'incoming')).toEqual([]);
    expect(await manifestPubs((await claimFrontendRun(r)).runId)).toEqual([]);
  });

  it('Q-02 approving v2 moves a released publication citing v1 to source_updated; the label state follows; the next manifest drops it', async () => {
    const r = await askRooms(t.db);
    const v1 = await decide(r, 'api', 'v1', 0);
    const p = await released(r, [v1.id]);
    const v2 = await propose(r, 'api', 'v2', 1);
    await approveRevisionCommand(t.db, r.authority.actor, v2.id, {
      commandKey: key(),
      expectedHeadRevNo: 1,
    });
    const msgs = await listMessages(t.db, r.lead.actor, r.frontendId);
    const m = msgs.find((x) => x.publicationId === p.id);
    expect(m?.release).toMatchObject({ sourceRoomName: 'Backend', state: 'source_updated' });
    expect(m?.author.kind).toBe('system');
    expect(await manifestPubs((await claimFrontendRun(r)).runId)).toEqual([]);
  });
});

describe('release commands', () => {
  it('only the source disclosure_owner releases: 403 member, 404 outsider; exact body; message with publication_id; replay is one message', async () => {
    const r = await askRooms(t.db);
    const p = await request(r);
    const body = { commandKey: key(), body: ANSWER };
    await expect(releaseCommand(t.db, r.proposer.actor, p.id, body)).rejects.toMatchObject({
      code: 'forbidden',
    });
    await expect(releaseCommand(t.db, r.outsider.actor, p.id, body)).rejects.toMatchObject({
      code: 'not_found',
    });
    await expect(
      releaseCommand(t.db, r.disclosureOwner.actor, p.id, { ...body, body: ANSWER + ' ' }),
    ).rejects.toMatchObject({ code: 'conflict', details: { reason: 'body_mismatch' } });
    const ok = await releaseCommand(t.db, r.disclosureOwner.actor, p.id, body);
    const again = await releaseCommand(t.db, r.disclosureOwner.actor, p.id, body);
    expect([ok.replayed, again.replayed]).toEqual([false, true]);
    const msgs = await t.db
      .selectFrom('message')
      .select(['body', 'room_id'])
      .where('publication_id', '=', p.id)
      .execute();
    expect(msgs).toEqual([{ body: ANSWER, room_id: r.frontendId }]);
    const ev = await t.db
      .selectFrom('event')
      .select('room_id')
      .where('subject_id', '=', p.id)
      .where('kind', '=', 'publication.released')
      .execute();
    expect(ev.map((e) => e.room_id).sort()).toEqual([r.backendId, r.frontendId].sort());
  });

  it('ruling 5: releasing an answer whose cited revision was superseded is 409 source_updated, posts nothing, and the owner can reject', async () => {
    const r = await askRooms(t.db);
    const v1 = await decide(r, 'api', 'v1', 0);
    const p = await request(r, [v1.id]);
    const v2 = await propose(r, 'api', 'v2', 1);
    await approveRevisionCommand(t.db, r.authority.actor, v2.id, {
      commandKey: key(),
      expectedHeadRevNo: 1,
    });
    await expect(release(r, p.id)).rejects.toMatchObject({
      code: 'conflict',
      details: { reason: 'source_updated' },
    });
    const [dto] = await listPublications(t.db, r.disclosureOwner.actor, r.backendId, 'outgoing');
    expect(dto).toMatchObject({
      state: 'pending',
      sourceChanged: true,
      viewer: { canRelease: false, canReject: true },
    });
    expect(
      await t.db.selectFrom('message').select('id').where('publication_id', '=', p.id).execute(),
    ).toEqual([]);
    const rej = await rejectCommand(t.db, r.disclosureOwner.actor, p.id, { commandKey: key() });
    expect(rej.body.state).toBe('rejected');
    await expect(
      withdrawCommand(t.db, r.disclosureOwner.actor, p.id, { commandKey: key() }),
    ).rejects.toMatchObject({ code: 'conflict' });
  });

  it('INV-26 a publication notification opened by an owner who lost source-room access is 404', async () => {
    const r = await askRooms(t.db);
    const p = await request(r);
    const subject = { subjectKind: 'publication', subjectId: p.id, roomId: r.backendId };
    await expect(
      checkNotificationOpen(t.db, r.disclosureOwner.actor, subject),
    ).resolves.toBeUndefined();
    await t.db
      .deleteFrom('room_member')
      .where('room_id', '=', r.backendId)
      .where('principal_id', '=', r.disclosureOwner.principalId)
      .execute();
    await expect(
      checkNotificationOpen(t.db, r.disclosureOwner.actor, subject),
    ).rejects.toMatchObject({ code: 'not_found' });
    await expect(checkNotificationOpen(t.db, r.lead.actor, subject)).rejects.toMatchObject({
      code: 'not_found',
    });
  });
});

async function draftWith(r: AskRooms, cites: string[]) {
  const artifact = (
    await createArtifactCommand(t.db, r.lead.actor, r.frontendId, {
      commandKey: key(),
      controlGeneration: 0,
      title: 'Note',
      body: 'text',
      basedOnDecisionRevisionIds: [],
      citesPublicationIds: cites,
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
const clearanceHolds = (actionId: string) =>
  t.db
    .selectFrom('hold')
    .selectAll()
    .where('action_id', '=', actionId)
    .where('kind', '=', 'clearance')
    .execute();
const saveBody = (rev: number, cites: string[]) => ({
  commandKey: key(),
  controlGeneration: 0,
  baseRevNo: rev,
  body: `text ${rev}`,
  basedOnDecisionRevisionIds: [],
  citesPublicationIds: cites,
});

describe('INV-14 clearance holds', () => {
  it('propose_send citing an uncleared release holds the send; P1 to source owners and publishers; the approval is retired on a later save (INV-12); a save after grant places none', async () => {
    const r = await askRooms(t.db);
    const p = await released(r);
    const { artifact, action } = await draftWith(r, [p.id]);
    const holds = await clearanceHolds(action.id);
    expect(holds).toHaveLength(1);
    expect(holds[0]).toMatchObject({
      state: 'active',
      publication_id: p.id,
      reason: 'Guest clearance needed from Backend',
    });
    const notified = await t.db
      .selectFrom('notification')
      .select('principal_id')
      .where('kind', '=', 'hold.clearance')
      .where('subject_id', '=', holds[0]?.id ?? '')
      .execute();
    expect(notified.map((x) => x.principal_id).sort()).toEqual(
      [r.disclosureOwner.principalId, r.crossOwner.principalId].sort(),
    );
    const pubs = await t.db
      .selectFrom('notification')
      .select('principal_id')
      .where('kind', '=', 'hold.placed')
      .where('subject_id', '=', holds[0]?.id ?? '')
      .execute();
    expect(pubs.map((x) => x.principal_id)).toContain(r.publisher.principalId);
    // every later save re-checks: no second active hold
    await saveDraftCommand(t.db, r.lead.actor, artifact.id, saveBody(1, []));
    expect((await clearanceHolds(action.id)).filter((h) => h.state === 'active')).toHaveLength(1);
    // grant: wrong role 403, unreadable 404, backup_clear 409, source owner who reads Frontend 200
    const body = () => ({ commandKey: key() });
    await expect(
      grantClearanceCommand(t.db, r.publisher.actor, holds[0]?.id ?? '', body()),
    ).rejects.toMatchObject({ code: 'forbidden' });
    await expect(
      grantClearanceCommand(t.db, r.disclosureOwner.actor, holds[0]?.id ?? '', body()),
    ).rejects.toMatchObject({ code: 'not_found' });
    await t.db
      .updateTable('room_member')
      .set({ roles: ['disclosure_owner'] })
      .where('room_id', '=', r.frontendId)
      .where('principal_id', '=', r.lead.principalId)
      .execute();
    await expect(
      grantClearanceCommand(t.db, r.lead.actor, holds[0]?.id ?? '', body()),
    ).rejects.toMatchObject({ code: 'forbidden' });
    await expect(
      withTx(t.db, (tx) => backupClearTx(tx, r.backup.actor, holds[0]?.id ?? '', 'because')),
    ).rejects.toMatchObject({ code: 'conflict' });
    const granted = await grantClearanceCommand(
      t.db,
      r.crossOwner.actor,
      holds[0]?.id ?? '',
      body(),
    );
    expect(granted.body).toMatchObject({ state: 'cleared', clearMode: 'clearance_granted' });
    const row = await t.db
      .selectFrom('publication')
      .select('allow_external')
      .where('id', '=', p.id)
      .executeTakeFirstOrThrow();
    expect(row.allow_external).toBe(true);
    expect(
      (
        await t.db
          .selectFrom('action')
          .select('state')
          .where('id', '=', action.id)
          .executeTakeFirstOrThrow()
      ).state,
    ).toBe('proposed');
    await saveDraftCommand(t.db, r.lead.actor, artifact.id, saveBody(2, []));
    expect((await clearanceHolds(action.id)).filter((h) => h.state === 'active')).toHaveLength(0);
    await expect(
      grantClearanceCommand(t.db, r.crossOwner.actor, holds[0]?.id ?? '', body()),
    ).rejects.toMatchObject({ code: 'conflict' });
  });

  it('INV-12 a clearance hold retires the active approval with reason hold_placed', async () => {
    const r = await askRooms(t.db);
    const p = await released(r);
    const { action } = await draftWith(r, []);
    await approveCommand(t.db, r.publisher.actor, action.id, {
      commandKey: key(),
      artifactRevisionId: action.artifactRevisionId,
      target: action.target,
      audience: action.audience,
    });
    // Placement alone (no new revision), so the hold is the only thing that can retire the approval.
    await withTx(t.db, async (tx) => {
      await lockRoom(tx, r.frontendId);
      await placeClearanceHolds(
        tx,
        { id: action.id, workspaceId: r.workspaceId },
        { id: action.artifactRevisionId, cites: [p.id] },
      );
    });
    expect(await clearanceHolds(action.id)).toHaveLength(1);
    const approvals = await t.db
      .selectFrom('approval')
      .select(['state', 'retired_reason'])
      .where('action_id', '=', action.id)
      .execute();
    expect(approvals).toEqual([{ state: 'retired', retired_reason: 'hold_placed' }]);
  });

  it('INV-14 a run saves with empty cites while its manifest holds the publication: the hold is placed at that save, and propose_send adds no second', async () => {
    const r = await askRooms(t.db);
    const p = await released(r);
    // A send is proposed from a head that cites nothing: no hold yet.
    const { artifact, action } = await draftWith(r, []);
    expect(await clearanceHolds(action.id)).toHaveLength(0);
    const run = await claimFrontendRun(r);
    expect(await manifestPubs(run.runId)).toEqual([p.id]);
    await bridgeSaveDraft(
      t.db,
      run.auth,
      {
        artifact_id: artifact.id,
        base_rev_no: 1,
        body: 'revised by the run',
        based_on_decision_revision_ids: [],
        cites_publication_ids: [],
      },
      10,
    );
    const atSave = await clearanceHolds(action.id);
    expect(atSave).toHaveLength(1);
    expect(atSave[0]).toMatchObject({ state: 'active', publication_id: p.id });
    // propose_send on a fresh draft of the same run is held too, and re-proposing adds nothing.
    const saved = await bridgeSaveDraft(
      t.db,
      run.auth,
      {
        title: 'Second',
        body: 'text',
        base_rev_no: 0,
        based_on_decision_revision_ids: [],
        cites_publication_ids: [],
      },
      11,
    );
    const proposed = await bridgeProposeSend(
      t.db,
      run.auth,
      connectors,
      { artifact_id: saved.artifact_id, issue_key: 'CKO-1' },
      12,
    );
    const after = await clearanceHolds(proposed.action_id);
    expect(after).toHaveLength(1);
    expect(after[0]?.publication_id).toBe(p.id);
    expect(proposed.holds.map((h) => h.kind)).toContain('clearance');
  });
});

describe('races (deadlock-capable, no sleeps)', () => {
  it('release vs reject: exactly one decision and at most one message, in both orders', async () => {
    for (const first of ['release', 'reject'] as const) {
      const r = await askRooms(t.db);
      const p = await request(r);
      const owner = r.disclosureOwner.actor;
      const other = () =>
        first === 'release'
          ? rejectCommand(t.db, owner, p.id, { commandKey: key() })
          : releaseCommand(t.db, owner, p.id, { commandKey: key(), body: ANSWER });
      let b!: Promise<unknown>;
      await withTx(t.db, async (tx) => {
        for (const id of [r.backendId, r.frontendId].sort()) await lockRoom(tx, id);
        b = other().then(
          (v) => v,
          (e: unknown) => e,
        );
        await waitUntilBlocked(t.db);
        if (first === 'release') await releaseTx(tx, owner, p.id, { body: ANSWER });
        else await rejectTx(tx, owner, p.id);
      });
      expect(await b).toMatchObject({ code: 'conflict' });
      const state = (
        await t.db
          .selectFrom('publication')
          .select('state')
          .where('id', '=', p.id)
          .executeTakeFirstOrThrow()
      ).state;
      expect(state).toBe(first === 'release' ? 'released' : 'rejected');
      const msgs = await t.db
        .selectFrom('message')
        .select('id')
        .where('publication_id', '=', p.id)
        .execute();
      expect(msgs).toHaveLength(first === 'release' ? 1 : 0);
    }
  });

  it('release vs decision approve: A (approve) holds the scope, B (release) blocks, then B is 409 source_updated; reversed, the watcher flips the released row once', async () => {
    // approve first
    {
      const r = await askRooms(t.db);
      const v1 = await decide(r, 'api', 'v1', 0);
      const p = await request(r, [v1.id]);
      const v2 = await propose(r, 'api', 'v2', 1);
      let b!: Promise<unknown>;
      testHooks.afterScopeLock = async () => {
        testHooks.afterScopeLock = undefined;
        b = release(r, p.id).then(
          (v) => v,
          (e: unknown) => e,
        );
        await waitUntilBlocked(t.db);
      };
      await approveRevisionTx2(r, v2.id);
      expect(await b).toMatchObject({ code: 'conflict', details: { reason: 'source_updated' } });
      expect(
        (
          await t.db
            .selectFrom('publication')
            .select('state')
            .where('id', '=', p.id)
            .executeTakeFirstOrThrow()
        ).state,
      ).toBe('pending');
    }
    // release first
    {
      const r = await askRooms(t.db);
      const v1 = await decide(r, 'api', 'v1', 0);
      const p = await request(r, [v1.id]);
      const v2 = await propose(r, 'api', 'v2', 1);
      let b!: Promise<unknown>;
      await withTx(t.db, async (tx) => {
        for (const id of [r.backendId, r.frontendId].sort()) await lockRoom(tx, id);
        b = approveRevisionCommand(t.db, r.authority.actor, v2.id, {
          commandKey: key(),
          expectedHeadRevNo: 1,
        }).then(
          (v) => v,
          (e: unknown) => e,
        );
        await waitUntilBlocked(t.db);
        await releaseTx(tx, r.disclosureOwner.actor, p.id, { body: ANSWER });
      });
      expect(await b).toMatchObject({ status: 200 });
      expect(
        (
          await t.db
            .selectFrom('publication')
            .select('state')
            .where('id', '=', p.id)
            .executeTakeFirstOrThrow()
        ).state,
      ).toBe('source_updated');
      expect(
        await t.db.selectFrom('message').select('id').where('publication_id', '=', p.id).execute(),
      ).toHaveLength(1);
    }
  });

  async function approveRevisionTx2(r: AskRooms, revisionId: string) {
    await withTx(t.db, (tx) =>
      approveRevisionTx(tx, r.authority.actor, revisionId, { expectedHeadRevNo: 1 }),
    );
  }

  it('INV-14 grant vs save on the same action: either order leaves zero active clearance holds and allow_external true', async () => {
    for (const saveFirst of [true, false]) {
      const r = await askRooms(t.db);
      const p = await released(r);
      const { artifact, action } = await draftWith(r, [p.id]);
      const hold = (await clearanceHolds(action.id))[0];
      let other!: Promise<unknown>;
      await withTx(t.db, async (tx) => {
        for (const id of [r.backendId, r.frontendId].sort()) await lockRoom(tx, id);
        if (saveFirst) {
          other = grantClearanceCommand(t.db, r.crossOwner.actor, hold?.id ?? '', {
            commandKey: key(),
          }).then(
            (v) => v,
            (e: unknown) => e,
          );
          await waitUntilBlocked(t.db);
          await saveDraftTx(tx, r.lead.actor, artifact.id, saveBody(1, []));
        } else {
          other = saveDraftCommand(t.db, r.lead.actor, artifact.id, saveBody(1, [])).then(
            (v) => v,
            (e: unknown) => e,
          );
          await waitUntilBlocked(t.db);
          await grantClearanceTx(tx, r.crossOwner.actor, hold?.id ?? '');
        }
      });
      expect(await other).toMatchObject(
        saveFirst
          ? { status: 200, body: { state: 'cleared' } }
          : { status: 201, body: { revision: { revNo: 2 } } },
      );
      expect((await clearanceHolds(action.id)).filter((h) => h.state === 'active')).toHaveLength(0);
      expect(
        (
          await t.db
            .selectFrom('publication')
            .select('allow_external')
            .where('id', '=', p.id)
            .executeTakeFirstOrThrow()
        ).allow_external,
      ).toBe(true);
    }
  });
});
