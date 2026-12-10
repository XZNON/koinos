import type { Connector } from '@koinos/contracts';
import { createTestDb, type TestDb } from '@koinos/db/testing';
import { roomWithMaster, sendRoom, type SendRoom } from '@koinos/testkit';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { postMessageCommand } from '../chat/messages.js';
import { connectorRegistry } from '../connectors/registry.js';
import { claimRun } from '../runs/claim.js';
import { proposeSendCommand } from '../sends/actions.js';
import { approveCommand } from '../sends/approvals.js';
import { createArtifactCommand } from '../sends/artifacts.js';
import { confirmClaimCommand } from '../sends/claim.js';
import { restoreFixup } from './restore-fixup.js';

let t: TestDb;
const connectors = connectorRegistry([{ id: 'jira' } as unknown as Connector]);
const key = (): string => `01900000-0000-7000-8000-${crypto.randomUUID().slice(-12)}`;

beforeAll(async () => {
  t = await createTestDb();
});
afterAll(async () => {
  await t.destroy();
});

/** An action the publisher confirmed: `dispatching`, claimed by the publisher. */
async function dispatchingAction(r: SendRoom): Promise<string> {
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
  await confirmClaimCommand(
    t.db,
    r.publisher.actor,
    action.id,
    { commandKey: key(), approvalId: approval.id },
    { hasForgeUserToken: true },
  );
  return action.id;
}

/** A run of its own room, queued; `claimRun` moves it to `starting`. */
async function queuedRun(): Promise<string> {
  const f = await roomWithMaster(t.db);
  const out = await postMessageCommand(t.db, f.person.actor, f.roomId, {
    commandKey: key(),
    body: 'what is the plan?',
    addressedIds: [f.masterAgentId],
  });
  const run = await t.db
    .selectFrom('run')
    .select('id')
    .where('reply_request_id', '=', out.body.replyRequests[0]?.id ?? '')
    .executeTakeFirstOrThrow();
  return run.id;
}

const runRow = (id: string) =>
  t.db.selectFrom('run').selectAll().where('id', '=', id).executeTakeFirstOrThrow();
const actionState = async (id: string) =>
  (await t.db.selectFrom('action').select('state').where('id', '=', id).executeTakeFirstOrThrow())
    .state;

describe('restore-fixup (12 section 5, D19, INV-30)', () => {
  it('a dispatching action becomes unknown with one P0 to the publisher and a reconcile job; a second run changes nothing', async () => {
    const r = await sendRoom(t.db, { installation: true });
    const id = await dispatchingAction(r);
    expect(await actionState(id)).toBe('dispatching');

    const first = await restoreFixup(t.db);
    expect(first.actions).toBeGreaterThanOrEqual(1);
    expect(await actionState(id)).toBe('unknown');
    const p0 = await t.db
      .selectFrom('notification')
      .select(['principal_id', 'priority'])
      .where('kind', '=', 'action.unknown')
      .where('subject_id', '=', id)
      .execute();
    expect(p0).toEqual([{ principal_id: r.publisher.principalId, priority: 0 }]);
    const reconcile = await t.db
      .selectFrom('job')
      .select('kind')
      .where('dedupe_key', 'like', `action.reconcile:${id}:%`)
      .execute();
    expect(reconcile).toHaveLength(1);

    const events = async () =>
      (await t.db.selectFrom('event').select('id').where('subject_id', '=', id).execute()).length;
    const before = await events();
    const second = await restoreFixup(t.db);
    expect(second).toEqual({ actions: 0, runs: 0, jobs: 0 });
    expect(await events()).toBe(before);
    expect(
      await t.db
        .selectFrom('notification')
        .select('id')
        .where('kind', '=', 'action.unknown')
        .where('subject_id', '=', id)
        .execute(),
    ).toHaveLength(1);
  });

  it('INV-30 starting, running and paused_provider runs end failed with the token revoked; queued and ended runs are untouched', async () => {
    const starting = await queuedRun();
    const running = await queuedRun();
    const paused = await queuedRun();
    const queued = await queuedRun();
    const done = await queuedRun();
    for (const id of [starting, running, paused, done]) await claimRun(t.db, id);
    await t.db.updateTable('run').set({ state: 'running' }).where('id', '=', running).execute();
    await t.db
      .updateTable('run')
      .set({ state: 'paused_provider' })
      .where('id', '=', paused)
      .execute();
    await t.db
      .updateTable('run')
      .set({ state: 'completed', ended_at: new Date(), token_revoked_at: new Date() })
      .where('id', '=', done)
      .execute();

    await restoreFixup(t.db);

    for (const id of [starting, running, paused]) {
      const row = await runRow(id);
      expect(row.state).toBe('failed');
      expect(row.error).toBe('worker_restart');
      expect(row.token_revoked_at).not.toBeNull();
    }
    expect((await runRow(queued)).state).toBe('queued');
    expect((await runRow(done)).state).toBe('completed');
    expect(await restoreFixup(t.db)).toEqual({ actions: 0, runs: 0, jobs: 0 });
  });

  it('a claimed job becomes queued; queued, done and dead jobs are untouched', async () => {
    const mk = (state: string) =>
      t.db
        .insertInto('job')
        .values({
          lane: 'web',
          kind: 'noop',
          payload: '{}',
          state,
          ...(state === 'claimed' ? { locked_until: new Date(Date.now() + 60_000) } : {}),
        })
        .returning('id')
        .executeTakeFirstOrThrow();
    const claimed = await mk('claimed');
    const others = await Promise.all(['queued', 'done', 'dead'].map(mk));

    const out = await restoreFixup(t.db);
    expect(out.jobs).toBeGreaterThanOrEqual(1);

    const state = async (id: string) =>
      await t.db
        .selectFrom('job')
        .select(['state', 'locked_until'])
        .where('id', '=', id)
        .executeTakeFirstOrThrow();
    expect(await state(claimed.id)).toEqual({ state: 'queued', locked_until: null });
    expect((await Promise.all(others.map((o) => state(o.id)))).map((s) => s.state)).toEqual([
      'queued',
      'done',
      'dead',
    ]);
  });
});
