import { createTestDb, type TestDb } from '@koinos/db/testing';
import { roomWithMaster, type RoomWithMaster } from '@koinos/testkit';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { postMessageCommand } from '../chat/messages.js';
import { bridgeGet, CONTEXT_PAGE_CHARS } from '../runs/bridge.js';
import { claimRun } from '../runs/claim.js';
import { getProvenance } from '../runs/provenance.js';
import { authenticateRunToken } from '../runs/token.js';
import { createArtifactCommand, saveDraftCommand } from '../sends/artifacts.js';
import { bridgeSaveDraft } from '../sends/bridge.js';

// 08 §2 section 4c: drafts of the audience room reach reply runs; `get artifact:<id>[@<rev_no>]`.
let t: TestDb;
beforeAll(async () => {
  t = await createTestDb();
});
afterAll(async () => {
  await t.destroy();
});

const key = (): string => `01900000-0000-7000-8000-${crypto.randomUUID().slice(-12)}`;

async function generation(roomId: string): Promise<number> {
  const room = await t.db
    .selectFrom('room')
    .select('control_generation')
    .where('id', '=', roomId)
    .executeTakeFirstOrThrow();
  return room.control_generation;
}

/** A draft saved by the room's person over the same command the HTTP route runs. */
async function personDraft(f: RoomWithMaster, title: string, body: string): Promise<string> {
  const out = await createArtifactCommand(t.db, f.person.actor, f.roomId, {
    commandKey: key(),
    controlGeneration: await generation(f.roomId),
    title,
    body,
    basedOnDecisionRevisionIds: [],
    citesPublicationIds: [],
  });
  return out.body.id;
}

async function personRevision(f: RoomWithMaster, id: string, baseRevNo: number, body: string) {
  return saveDraftCommand(t.db, f.person.actor, id, {
    commandKey: key(),
    controlGeneration: await generation(f.roomId),
    baseRevNo,
    body,
    basedOnDecisionRevisionIds: [],
    citesPublicationIds: [],
  });
}

async function replyRun(f: RoomWithMaster) {
  await t.db
    .updateTable('run')
    .set({ state: 'completed', token_revoked_at: new Date(), ended_at: new Date() })
    .where('room_id', '=', f.roomId)
    .where('state', 'in', ['starting', 'running'])
    .execute();
  await t.db
    .updateTable('reply_request')
    .set({ state: 'answered' })
    .where('room_id', '=', f.roomId)
    .where('state', '=', 'running')
    .execute();
  const out = await postMessageCommand(t.db, f.person.actor, f.roomId, {
    commandKey: key(),
    body: 'revise the plan',
    addressedIds: [f.masterAgentId],
  });
  const run = await t.db
    .selectFrom('run')
    .select('id')
    .where('reply_request_id', '=', out.body.replyRequests[0]?.id ?? '')
    .executeTakeFirstOrThrow();
  const claimed = await claimRun(t.db, run.id);
  if (claimed.status !== 'claimed') throw new Error(claimed.status);
  const auth = await authenticateRunToken(t.db, claimed.token);
  if (!auth) throw new Error('auth');
  const manifest = await t.db
    .selectFrom('manifest')
    .select('sources')
    .where('run_id', '=', claimed.runId)
    .executeTakeFirstOrThrow();
  return {
    runId: claimed.runId,
    context: claimed.context,
    auth,
    sources: manifest.sources as unknown as {
      kind: string;
      id: string;
      revision: number;
      reason: string;
    }[],
  };
}

const draftSources = (r: { sources: { kind: string; id: string }[] }): string[] =>
  r.sources.filter((s) => s.kind === 'artifact').map((s) => s.id);

const notFound = { code: 'not_found' };

describe('reply run: drafts in this room', () => {
  it('a draft saved by a person is in the next reply run context and manifest; other rooms and workspaces never are', async () => {
    const f = await roomWithMaster(t.db);
    const sibling = await roomWithMaster(t.db, { workspaceId: f.workspaceId, name: 'Elsewhere' });
    const otherWs = await roomWithMaster(t.db);
    const id = await personDraft(f, 'Payment retry plan', 'Retry three times.');
    await personRevision(f, id, 1, 'Retry three times, then give up.');
    await personDraft(sibling, 'Sibling room draft', 'sibling text');
    await personDraft(otherWs, 'Foreign draft', 'foreign text');
    const r = await replyRun(f);
    expect(r.context).toContain('## Drafts in this room');
    expect(r.context).toContain(`artifact ${id}, head revision 2`);
    expect(r.context).toContain('Retry three times, then give up.');
    expect(r.context).not.toContain('Retry three times.\n');
    expect(r.sources.find((s) => s.id === id)).toEqual({
      kind: 'artifact',
      id,
      revision: 2,
      reason: 'room-drafts',
    });
    expect(draftSources(r)).toHaveLength(1);
    for (const text of ['Sibling room draft', 'sibling text', 'Foreign draft', 'foreign text']) {
      expect(r.context).not.toContain(text);
    }
  });

  it('keeps only the 10 most recently changed drafts', async () => {
    const f = await roomWithMaster(t.db);
    const ids: string[] = [];
    for (let i = 0; i < 12; i++) ids.push(await personDraft(f, `Draft number ${i}`, 'body'));
    // Draft 0 changes last, draft 1 never again: draft 1 is the oldest and drops out with draft 0 kept.
    await personRevision(f, ids[0] ?? '', 1, 'changed last');
    const r = await replyRun(f);
    expect(draftSources(r)).toHaveLength(10);
    expect(draftSources(r)).toContain(ids[0]);
    expect(draftSources(r)).not.toContain(ids[1]);
    expect(draftSources(r)).not.toContain(ids[2]);
  });

  it('INV-05 Why? shows the draft with its title to a reader and only counts one it may not read', async () => {
    const f = await roomWithMaster(t.db);
    const id = await personDraft(f, 'Payment retry plan', 'text');
    const r = await replyRun(f);
    const reply = await t.db
      .insertInto('message')
      .values({
        workspace_id: f.workspaceId,
        room_id: f.roomId,
        seq: '9999',
        author_principal_id: f.masterAgentId,
        real_principal_id: f.masterAgentId,
        run_id: r.runId,
        body: 'done',
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    const why = await getProvenance(t.db, f.person.actor, reply.id);
    expect(why.sources.find((s) => s.id === id)).toMatchObject({
      kind: 'artifact',
      title: 'Payment retry plan',
      revision: 1,
      reason: 'room-drafts',
    });
    // A draft of a room the viewer cannot read, listed in a manifest, is counted and never named.
    const priv = await roomWithMaster(t.db, {
      workspaceId: f.workspaceId,
      name: 'Backend',
      private: true,
    });
    const secret = await personDraft(priv, 'Secret plan', 'secret');
    await t.db
      .updateTable('manifest')
      .set({
        sources: JSON.stringify([
          ...r.sources,
          { kind: 'artifact', id: secret, revision: 1, reason: 'room-drafts' },
        ]),
      })
      .where('run_id', '=', r.runId)
      .execute();
    const again = await getProvenance(t.db, f.person.actor, reply.id);
    expect(again.hiddenCount).toBe(1);
    expect(JSON.stringify(again)).not.toContain('Secret plan');
    expect(again.sources.some((x) => x.id === secret)).toBe(false);
  });

  it('a bridge save_draft with the listed ID and revision adds the next revision for the controller', async () => {
    const f = await roomWithMaster(t.db);
    const id = await personDraft(f, 'Payment retry plan', 'Retry three times.');
    const r = await replyRun(f);
    expect(r.auth.readOnly).toBe(false);
    const out = await bridgeSaveDraft(
      t.db,
      r.auth,
      {
        artifact_id: id,
        base_rev_no: 1,
        body: 'Retry three times. The wait grows between retries.',
        based_on_decision_revision_ids: [],
        cites_publication_ids: [],
      },
      1,
    );
    expect(out).toMatchObject({ artifact_id: id, rev_no: 2 });
    const artifacts = await t.db
      .selectFrom('artifact')
      .select('id')
      .where('room_id', '=', f.roomId)
      .execute();
    expect(artifacts).toHaveLength(1);
    const head = await t.db
      .selectFrom('artifact_revision')
      .select(['rev_no', 'run_id'])
      .where('artifact_id', '=', id)
      .where('rev_no', '=', 2)
      .executeTakeFirstOrThrow();
    expect(head.run_id).toBe(r.runId);
  });
});

describe('get artifact:<id>[@<rev_no>]', () => {
  it('serves the head, a named revision and pages a long text; the ID and revisions sit outside <untrusted>', async () => {
    const f = await roomWithMaster(t.db);
    const long = 'Z'.repeat(CONTEXT_PAGE_CHARS + 500);
    const id = await personDraft(f, 'Long plan', 'first text');
    await personRevision(f, id, 1, long);
    const r = await replyRun(f);
    expect(r.context.split('Z'.repeat(1600)).length).toBe(1);
    expect(r.context).toContain(`ref "artifact:${id}"`);
    const head = await bridgeGet(t.db, r.auth, { ref: `artifact:${id}` });
    expect(head).toMatchObject({ kind: 'artifact', revision: 2, next_after: 1 });
    expect(head.markdown.split('<untrusted>')[0]).toContain(
      `Draft ${id}, revision 2, head revision 2`,
    );
    const second = await bridgeGet(t.db, r.auth, { ref: `artifact:${id}`, after: 1 });
    expect(((head.markdown + second.markdown).match(/Z/g) ?? []).length).toBe(
      CONTEXT_PAGE_CHARS + 500,
    );
    expect(second.next_after).toBeUndefined();
    const one = await bridgeGet(t.db, r.auth, { ref: `artifact:${id}@1` });
    expect(one).toMatchObject({ kind: 'artifact', revision: 1 });
    expect(one.markdown).toContain('first text');
    expect(one.markdown).toContain(`Draft ${id}, revision 1, head revision 2`);
  });

  it('INV-05 anything outside this run manifest is not_found: other room, other workspace, late, random, bad revision', async () => {
    const f = await roomWithMaster(t.db);
    const sibling = await roomWithMaster(t.db, { workspaceId: f.workspaceId, name: 'Elsewhere' });
    const otherWs = await roomWithMaster(t.db);
    const id = await personDraft(f, 'Listed', 'listed text');
    const elsewhere = await personDraft(sibling, 'Elsewhere', 'x');
    const foreign = await personDraft(otherWs, 'Foreign', 'x');
    const r = await replyRun(f);
    const late = await personDraft(f, 'Made after the run started', 'late');
    for (const ref of [
      `artifact:${elsewhere}`,
      `artifact:${foreign}`,
      `artifact:${late}`,
      `artifact:${crypto.randomUUID()}`,
      `artifact:${id}@2`,
      `artifact:${id}@0`,
      `artifact:${id}@-1`,
      `artifact:${id}@`,
      `artifact:${id}@1x`,
      `artifact:${elsewhere}@1`,
      'artifact:not-an-id',
    ]) {
      await expect(bridgeGet(t.db, r.auth, { ref })).rejects.toMatchObject(notFound);
    }
  });

  it('a draft moved to another room after compile is not_found', async () => {
    const f = await roomWithMaster(t.db);
    const sibling = await roomWithMaster(t.db, { workspaceId: f.workspaceId, name: 'Elsewhere' });
    const id = await personDraft(f, 'Moves', 'text');
    const r = await replyRun(f);
    await t.db
      .updateTable('artifact')
      .set({ room_id: sibling.roomId })
      .where('id', '=', id)
      .execute();
    await expect(bridgeGet(t.db, r.auth, { ref: `artifact:${id}` })).rejects.toMatchObject(
      notFound,
    );
  });

  it('when the head moves during the run, get serves the new head and save_draft on the old base is head_moved', async () => {
    const f = await roomWithMaster(t.db);
    const id = await personDraft(f, 'Moving', 'one');
    const r = await replyRun(f);
    await personRevision(f, id, 1, 'two, saved during the run');
    const head = await bridgeGet(t.db, r.auth, { ref: `artifact:${id}` });
    expect(head).toMatchObject({ revision: 2 });
    expect(head.markdown).toContain('two, saved during the run');
    expect((await bridgeGet(t.db, r.auth, { ref: `artifact:${id}@1` })).markdown).toContain('one');
    await expect(
      bridgeSaveDraft(
        t.db,
        r.auth,
        {
          artifact_id: id,
          base_rev_no: 1,
          body: 'three',
          based_on_decision_revision_ids: [],
          cites_publication_ids: [],
        },
        2,
      ),
    ).rejects.toMatchObject({ code: 'head_moved' });
  });
});
