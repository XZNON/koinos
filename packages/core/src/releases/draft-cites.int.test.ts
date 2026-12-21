import type { Connector } from '@koinos/contracts';
import { createTestDb, type TestDb } from '@koinos/db/testing';
import { askRooms, type AskRooms } from '@koinos/testkit';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { postMessageCommand } from '../chat/messages.js';
import { connectorRegistry } from '../connectors/registry.js';
import { bridgeGet } from '../runs/bridge.js';
import { claimRun } from '../runs/claim.js';
import { getProvenance } from '../runs/provenance.js';
import { authenticateRunToken } from '../runs/token.js';
import { createArtifactCommand, saveDraftCommand } from '../sends/artifacts.js';
import { bridgeProposeSend, bridgeSaveDraft } from '../sends/bridge.js';
import { releaseCommand, requestReleaseCommand, withdrawCommand } from './index.js';

// INV-14 with drafts in the context (08 §2 section 4c): the publications a listed draft cites are
// effective cites of the run whatever their state, so copying the text never drops a clearance hold.
const connectors = connectorRegistry([{ id: 'jira' } as unknown as Connector]);
let t: TestDb;
let n = 0;
const key = (): string => `01900000-0000-7000-8000-${(++n).toString(16).padStart(12, '0')}`;
const ANSWER = 'Use cursor pagination; page size 50.';

beforeAll(async () => {
  t = await createTestDb();
});
afterAll(async () => {
  await t.destroy();
});

const releasedPublication = async (r: AskRooms): Promise<string> => {
  const p = (
    await requestReleaseCommand(t.db, r.proposer.actor, r.backendId, {
      commandKey: key(),
      audienceRoomId: r.frontendId,
      body: ANSWER,
      citedDecisionRevisionIds: [],
    })
  ).body;
  await releaseCommand(t.db, r.disclosureOwner.actor, p.id, { commandKey: key(), body: ANSWER });
  return p.id;
};

const draftCiting = async (r: AskRooms, cites: string[]): Promise<string> =>
  (
    await createArtifactCommand(t.db, r.lead.actor, r.frontendId, {
      commandKey: key(),
      controlGeneration: 0,
      title: 'Source draft',
      body: 'Draft text',
      basedOnDecisionRevisionIds: [],
      citesPublicationIds: cites,
    })
  ).body.id;

async function claimFrontendRun(r: AskRooms) {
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
    body: 'copy the draft into a new one',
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
  const m = await t.db
    .selectFrom('manifest')
    .select(['publication_ids', 'sources'])
    .where('run_id', '=', run.id)
    .executeTakeFirstOrThrow();
  return {
    runId: run.id,
    context: c.context,
    auth,
    publicationIds: m.publication_ids,
    sources: m.sources as unknown as { kind: string; id: string }[],
  };
}

const clearanceHolds = (actionId: string) =>
  t.db
    .selectFrom('hold')
    .selectAll()
    .where('action_id', '=', actionId)
    .where('kind', '=', 'clearance')
    .execute();

describe.each(['source_updated', 'withdrawn'] as const)(
  'INV-14 a draft cites a release that is now %s',
  (state) => {
    const leave = async (r: AskRooms, pub: string) => {
      if (state === 'withdrawn') {
        await withdrawCommand(t.db, r.disclosureOwner.actor, pub, { commandKey: key() });
      } else {
        await t.db
          .updateTable('publication')
          .set({ state: 'source_updated' })
          .where('id', '=', pub)
          .execute();
      }
    };

    it('copying its text into a new draft with no cites still places the clearance hold', async () => {
      const r = await askRooms(t.db);
      const pub = await releasedPublication(r);
      const a = await draftCiting(r, [pub]);
      await leave(r, pub);
      const run = await claimFrontendRun(r);
      // The publications section no longer lists P, but the cited draft is in the context.
      expect(run.sources.some((s) => s.kind === 'publication')).toBe(false);
      expect(run.sources.some((s) => s.kind === 'artifact' && s.id === a)).toBe(true);
      expect(run.publicationIds).toEqual([pub]);
      const saved = await bridgeSaveDraft(
        t.db,
        run.auth,
        {
          title: 'Copy',
          body: 'Draft text',
          base_rev_no: 0,
          based_on_decision_revision_ids: [],
          cites_publication_ids: [],
        },
        1,
      );
      const rev = await t.db
        .selectFrom('artifact_revision')
        .select('cites_publication_ids')
        .where('artifact_id', '=', saved.artifact_id)
        .executeTakeFirstOrThrow();
      expect(rev.cites_publication_ids).toEqual([pub]);
      const proposed = await bridgeProposeSend(
        t.db,
        run.auth,
        connectors,
        { artifact_id: saved.artifact_id, issue_key: 'CKO-1' },
        2,
      );
      const holds = await clearanceHolds(proposed.action_id);
      expect(holds).toHaveLength(1);
      expect(holds[0]).toMatchObject({ state: 'active', publication_id: pub });
    });

    it("the publication's own text is neither in the context, served, nor listed in Why?", async () => {
      const r = await askRooms(t.db);
      const pub = await releasedPublication(r);
      await draftCiting(r, [pub]);
      await leave(r, pub);
      const run = await claimFrontendRun(r);
      expect(run.context).not.toContain(ANSWER);
      await expect(bridgeGet(t.db, run.auth, { ref: `publication:${pub}` })).rejects.toMatchObject({
        code: 'not_found',
      });
      const reply = await t.db
        .insertInto('message')
        .values({
          workspace_id: r.workspaceId,
          room_id: r.frontendId,
          seq: '9999',
          author_principal_id: r.masterAgentId,
          real_principal_id: r.masterAgentId,
          body: 'done',
          run_id: run.runId,
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      const why = await getProvenance(t.db, r.lead.actor, reply.id);
      expect(why.sources.some((s) => s.kind === 'publication')).toBe(false);
      expect(JSON.stringify(why)).not.toContain(pub);
    });
  },
);

describe('INV-14 get artifact: never serves a revision whose cites the manifest lacks', () => {
  it('a revision saved after compile that cites another release is not_found; earlier revisions stay served', async () => {
    const r = await askRooms(t.db);
    const first = await releasedPublication(r);
    const a = await draftCiting(r, [first]);
    const run = await claimFrontendRun(r);
    expect(run.publicationIds).toEqual([first]);
    const second = await releasedPublication(r);
    await saveDraftCommand(t.db, r.lead.actor, a, {
      commandKey: key(),
      controlGeneration: 0,
      baseRevNo: 1,
      body: 'Revision two cites a newer release',
      basedOnDecisionRevisionIds: [],
      citesPublicationIds: [second],
    });
    for (const ref of [`artifact:${a}`, `artifact:${a}@2`]) {
      await expect(bridgeGet(t.db, run.auth, { ref })).rejects.toMatchObject({
        code: 'not_found',
      });
    }
    expect((await bridgeGet(t.db, run.auth, { ref: `artifact:${a}@1` })).markdown).toContain(
      'Draft text',
    );
    // A revision citing only what the manifest carries is served as the head.
    await saveDraftCommand(t.db, r.lead.actor, a, {
      commandKey: key(),
      controlGeneration: 0,
      baseRevNo: 2,
      body: 'Revision three cites the first release only',
      basedOnDecisionRevisionIds: [],
      citesPublicationIds: [],
    });
    // Effective cites carry forward from the head, so revision 3 still cites `second`: refused.
    await expect(bridgeGet(t.db, run.auth, { ref: `artifact:${a}` })).rejects.toMatchObject({
      code: 'not_found',
    });
  });
});
