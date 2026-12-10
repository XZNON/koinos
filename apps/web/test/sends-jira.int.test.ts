import { createJiraConnector } from '@koinos/connectors';
import { ActionDto } from '@koinos/contracts';
import {
  applySendOutcome,
  claimDispatch,
  confirmClaimCommand,
  connectorRegistry,
  EMPTY_CONNECTOR_REGISTRY,
  dispatchTimeout,
  registerDispatchEndHook,
  sweepDispatching,
  type DispatchEnd,
} from '@koinos/core';
import { sql, withTx } from '@koinos/db';
import {
  TEST_APP_ID,
  assertNoRowContains,
  createFitSigner,
  sendRoom,
  startFakeJira,
  type FakeJira,
  type SendRoom,
} from '@koinos/testkit';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { actionReconcile } from '../src/jobs/handlers/action-reconcile.js';
import { WEB_HANDLERS } from '../src/jobs/handlers/index.js';
import { startJobLoop } from '../src/jobs/loop.js';
import { startForgeApp, userTokenFor, type ForgeTestApp } from './forge-helpers.js';
import { api, commandKey, sessionFor } from './helpers.js';

let s: ForgeTestApp;
let jira: FakeJira;
const registry = connectorRegistry([createJiraConnector()]);
const ends: DispatchEnd[] = [];
const unhook = registerDispatchEndHook((_tx, end) => {
  ends.push(end);
  return Promise.resolve();
});

beforeAll(async () => {
  jira = await startFakeJira();
  jira.setIssue('CKO-1', { summary: 'Demo', status: 'Open', statusCategory: 'new' });
  s = await startForgeApp(
    { signer: await createFitSigner(), jira, appId: TEST_APP_ID },
    { connectors: registry },
  );
});
afterAll(async () => {
  unhook();
  await s.close();
});
afterEach(() => {
  jira.dropReplyAfterCreate(false);
  jira.failComments(null);
  jira.hangComments(null);
  jira.commentAuthorOverride(null);
});

interface Sent {
  r: SendRoom;
  action: ActionDto;
  approvalId: string;
}

const fitFor = (r: SendRoom) => ({
  installationId: r.installationId!,
  accountId: r.publisherAccountId,
});
const confirmBody = (approvalId: string) => ({ commandKey: commandKey(), approvalId });

/** A room, a draft, a proposed send by the lead (cookie) and the publisher's approval (FIT). */
async function approved(): Promise<Sent> {
  const r = await sendRoom(s.t.db, { installation: true });
  const lead = await sessionFor(s.t, r.lead);
  const gen = (
    await s.t.db
      .selectFrom('room')
      .select('control_generation')
      .where('id', '=', r.roomId)
      .executeTakeFirstOrThrow()
  ).control_generation;
  const art = await api(s.app, 'POST', `/rooms/${r.roomId}/artifacts`, {
    session: lead,
    body: { commandKey: commandKey(), controlGeneration: gen, title: 'T', body: 'Hello **team**' },
  });
  expect(art.status).toBe(201);
  const proposed = await api(
    s.app,
    'POST',
    `/artifacts/${(art.body as { id: string }).id}/actions`,
    {
      session: lead,
      body: {
        commandKey: commandKey(),
        controlGeneration: gen,
        connector: 'jira',
        operation: 'comment.create',
        target: { issueKey: 'CKO-1' },
        audience: { issue: true },
      },
    },
  );
  expect(proposed.status).toBe(201);
  const action = ActionDto.parse(proposed.body);
  const approve = await s.fit('POST', `/api/v1/actions/${action.id}/approve`, {
    fit: fitFor(r),
    body: {
      commandKey: commandKey(),
      artifactRevisionId: action.artifactRevisionId,
      target: action.target,
      audience: action.audience,
    },
  });
  expect(approve.status).toBe(201);
  return { r, action, approvalId: (approve.body as { id: string }).id };
}

const confirm = (x: Sent, body = confirmBody(x.approvalId), o: object = {}) =>
  s.fit('POST', `/api/v1/actions/${x.action.id}/confirm`, { fit: fitFor(x.r), body, ...o });

const pubActor = (x: Sent) => ({
  workspaceId: x.r.workspaceId,
  principalId: x.r.publisher.principalId,
  realPrincipalId: x.r.publisher.principalId,
  kind: 'user' as const,
  isAdmin: false,
});

const row = (id: string) =>
  s.t.db.selectFrom('action').selectAll().where('id', '=', id).executeTakeFirstOrThrow();
const jobs = (kind: string, actionId: string) =>
  s.t.db
    .selectFrom('job')
    .selectAll()
    .where('kind', '=', kind)
    .where('payload', '@>', JSON.stringify({ action_id: actionId }) as never)
    .execute();
const notes = (actionId: string, kind: string) =>
  s.t.db
    .selectFrom('notification')
    .selectAll()
    .where('subject_id', '=', actionId)
    .where('kind', '=', kind)
    .execute();
const runJobs = async (): Promise<void> => {
  await s.t.db
    .updateTable('job')
    .set({ run_at: sql<Date>`now() - interval '1 second'` })
    .where('state', '=', 'queued')
    .execute();
  const loop = startJobLoop({
    deps: { db: s.t.db, registry, cache: s.cache },
    handlers: WEB_HANDLERS,
  });
  await loop.tick();
  await loop.stop();
};

describe('confirm over HTTP', () => {
  it('INV-13 20 concurrent confirms with a user token -> 1 POST, one posted; INV-16 replay never POSTs', async () => {
    const x = await approved();
    const before = jira.posts();
    const hooks = ends.length;
    const results = await Promise.all(
      Array.from({ length: 20 }, () => confirm(x, confirmBody(x.approvalId))),
    );
    const ok = results.filter((r) => r.status === 200);
    expect(ok).toHaveLength(1);
    expect(ok[0]?.body).toMatchObject({ state: 'posted', receipt: { markerVerified: true } });
    expect(results.filter((r) => r.status === 409)).toHaveLength(19);
    expect(jira.posts() - before).toBe(1);
    expect(ends.length - hooks).toBe(1);
    const comment = jira.comments('CKO-1').at(-1);
    expect(comment?.properties['koinos.action']).toEqual({ actionId: x.action.id, v: 1 });
    expect(comment?.authorAccountId).toBe(x.r.publisherAccountId);
    expect((await row(x.action.id)).state).toBe('posted');
    // replay of the winning key returns the stored final body, no POST; INV-16 reapplying outcome and jobs too
    const key = (
      await s.t.db
        .selectFrom('command_receipt')
        .select('command_key')
        .where(
          'result',
          '@>',
          JSON.stringify({ body: { id: x.action.id, state: 'posted' } }) as never,
        )
        .executeTakeFirstOrThrow()
    ).command_key;
    const replay = await confirm(x, { commandKey: key, approvalId: x.approvalId });
    expect(replay.status).toBe(200);
    expect(replay.body).toMatchObject({ state: 'posted' });
    await applySendOutcome(s.t.db, {
      actionId: x.action.id,
      outcome: { kind: 'unknown', reason: 'timeout', detail: 'late' },
    });
    await dispatchTimeout(s.t.db, x.action.id);
    await runJobs();
    expect((await row(x.action.id)).state).toBe('posted');
    expect(jira.posts() - before).toBe(1);
    expect(ends.length - hooks).toBe(1);
  });

  it('DN-4 a cookie confirm or a FIT without a user token -> 403 before any claim', async () => {
    const x = await approved();
    const before = jira.posts();
    const lead = await sessionFor(s.t, x.r.publisher);
    const cookie = await api(s.app, 'POST', `/actions/${x.action.id}/confirm`, {
      session: lead,
      body: confirmBody(x.approvalId),
    });
    expect(cookie.status).toBe(403);
    expect(cookie.body).toMatchObject({ error: { code: 'forge_invocation_required' } });
    const noToken = await confirm(x, confirmBody(x.approvalId), { userToken: null });
    expect(noToken.body).toMatchObject({ error: { code: 'forge_invocation_required' } });
    const check = await api(s.app, 'POST', `/actions/${x.action.id}/check-again`, {
      session: lead,
      body: { commandKey: commandKey() },
    });
    expect(check.status).toBe(403);
    expect((await row(x.action.id)).state).toBe('proposed');
    expect(
      (
        await s.t.db
          .selectFrom('approval')
          .select('state')
          .where('id', '=', x.approvalId)
          .executeTakeFirstOrThrow()
      ).state,
    ).toBe('active');
    expect(jira.posts() - before).toBe(0);
    expect(await jobs('action.dispatch_timeout', x.action.id)).toHaveLength(0);
    expect(
      await s.t.db
        .selectFrom('command_receipt')
        .select('command_key')
        .where('principal_id', '=', x.r.publisher.principalId)
        .execute(),
    ).toHaveLength(1); // only the approve receipt
  });

  it('pre-send failures: 401 -> proposed, approval retired(presend_failure), token evicted; 429 -> proposed, no retry', async () => {
    const x = await approved();
    const before = jira.posts();
    jira.failComments(401);
    const res = await confirm(x);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ state: 'proposed' });
    expect(
      await s.t.db
        .selectFrom('approval')
        .selectAll()
        .where('id', '=', x.approvalId)
        .executeTakeFirstOrThrow(),
    ).toMatchObject({ state: 'retired', retired_reason: 'presend_failure' });
    expect(s.cache.getUser(x.r.installationId!, x.r.publisherAccountId)).toBeUndefined();
    expect(jira.posts() - before).toBe(1);

    const y = await approved();
    jira.failComments(429);
    const limited = await confirm(y);
    expect(limited.body).toMatchObject({ state: 'proposed' });
    expect(jira.posts() - before).toBe(2);
  });

  it('rejected (403) -> failed with a P1 to the publisher', async () => {
    const x = await approved();
    jira.failComments(403);
    const res = await confirm(x);
    expect(res.body).toMatchObject({ state: 'failed' });
    const [note] = await notes(x.action.id, 'action.failed');
    expect(note).toMatchObject({ priority: 1, principal_id: x.r.publisher.principalId });
  });
});

describe('unknown outcomes (INV-17, D19)', () => {
  it('a dropped reply -> unknown with a P0 in the same transaction, one POST; reconcile finds the marker -> posted, P0 resolved', async () => {
    const x = await approved();
    const before = jira.posts();
    jira.dropReplyAfterCreate();
    const res = await confirm(x);
    expect(res.body).toMatchObject({ state: 'unknown' });
    expect(jira.posts() - before).toBe(1);
    const [p0] = await notes(x.action.id, 'action.unknown');
    expect(p0).toMatchObject({
      priority: 0,
      principal_id: x.r.publisher.principalId,
      state: 'created',
    });
    const [job] = await jobs('action.reconcile', x.action.id);
    expect(job?.dedupe_key).toBe(`action.reconcile:${x.action.id}:0`);
    expect(job?.payload).toEqual({ action_id: x.action.id });

    jira.dropReplyAfterCreate(false);
    await runJobs();
    expect((await row(x.action.id)).state).toBe('posted');
    expect((await notes(x.action.id, 'action.unknown'))[0]?.state).toBe('resolved');
    expect(jira.posts() - before).toBe(1);
  });

  it('reconcile without a credential changes nothing and chains the next job at the 09 offsets', async () => {
    const x = await approved();
    jira.dropReplyAfterCreate();
    await confirm(x);
    s.cache.evictInstallation(x.r.installationId!);
    await runJobs();
    expect((await row(x.action.id)).state).toBe('unknown');
    const keys = (await jobs('action.reconcile', x.action.id)).map((j) => j.dedupe_key).sort();
    expect(keys).toEqual([
      `action.reconcile:${x.action.id}:0`,
      `action.reconcile:${x.action.id}:1`,
    ]);
  });

  it('Check again by the publisher (FIT) -> 202 after one read; a posted action -> 409', async () => {
    const x = await approved();
    jira.dropReplyAfterCreate();
    await confirm(x);
    jira.dropReplyAfterCreate(false);
    const check = await s.fit('POST', `/api/v1/actions/${x.action.id}/check-again`, {
      fit: fitFor(x.r),
      body: { commandKey: commandKey() },
    });
    expect(check.status).toBe(202);
    expect(check.body).toMatchObject({ state: 'posted' });
    const again = await s.fit('POST', `/api/v1/actions/${x.action.id}/check-again`, {
      fit: fitFor(x.r),
      body: { commandKey: commandKey() },
    });
    expect(again.status).toBe(409);
  });

  it('send_again needs acknowledgeDuplicate; the retry points at the original revision and needs a fresh approve and confirm', async () => {
    const x = await approved();
    const before = jira.posts();
    jira.dropReplyAfterCreate();
    await confirm(x);
    jira.dropReplyAfterCreate(false);
    const bad = await s.fit('POST', `/api/v1/actions/${x.action.id}/send-again`, {
      fit: fitFor(x.r),
      body: { commandKey: commandKey() },
    });
    expect(bad.status).toBe(400);
    const res = await s.fit('POST', `/api/v1/actions/${x.action.id}/send-again`, {
      fit: fitFor(x.r),
      body: { commandKey: commandKey(), acknowledgeDuplicate: true },
    });
    expect(res.status).toBe(201);
    const next = ActionDto.parse(res.body);
    expect(next).toMatchObject({
      state: 'proposed',
      retryOf: x.action.id,
      artifactRevisionId: x.action.artifactRevisionId,
      approval: null,
    });
    expect((await row(x.action.id)).state).toBe('retried');
    expect((await notes(x.action.id, 'action.unknown'))[0]?.state).toBe('resolved');
    expect(jira.posts() - before).toBe(1);
    // the retry needs its own approval and confirm
    const approve = await s.fit('POST', `/api/v1/actions/${next.id}/approve`, {
      fit: fitFor(x.r),
      body: {
        commandKey: commandKey(),
        artifactRevisionId: next.artifactRevisionId,
        target: next.target,
        audience: next.audience,
      },
    });
    const sent = await s.fit('POST', `/api/v1/actions/${next.id}/confirm`, {
      fit: fitFor(x.r),
      body: confirmBody((approve.body as { id: string }).id),
    });
    expect(sent.body).toMatchObject({ state: 'posted' });
    expect(jira.posts() - before).toBe(2);
  });

  it('dispatch_timeout -> unknown with P0 and reconcile; a late confirmed -> posted, P0 resolved; a late rejected changes nothing', async () => {
    const x = await approved();
    await withTx(s.t.db, (tx) => claimDispatch(tx, pubActor(x), x.action.id, x.approvalId));
    expect(await jobs('action.dispatch_timeout', x.action.id)).toHaveLength(1);
    await dispatchTimeout(s.t.db, x.action.id);
    expect((await row(x.action.id)).state).toBe('unknown');
    expect(await notes(x.action.id, 'action.unknown')).toHaveLength(1);
    expect(await jobs('action.reconcile', x.action.id)).toHaveLength(1);
    await applySendOutcome(s.t.db, {
      actionId: x.action.id,
      outcome: { kind: 'rejected', reason: 'forbidden', status: 403, detail: 'late' },
    });
    expect((await row(x.action.id)).state).toBe('unknown');
    await applySendOutcome(s.t.db, {
      actionId: x.action.id,
      outcome: {
        kind: 'confirmed',
        receipt: {
          commentId: '1',
          issueKey: 'CKO-1',
          authorAccountId: 'a',
          created: new Date().toISOString(),
          markerVerified: true,
          url: '/browse/CKO-1',
        },
      },
    });
    expect((await row(x.action.id)).state).toBe('posted');
    expect((await notes(x.action.id, 'action.unknown'))[0]?.state).toBe('resolved');
  });

  it('boot sweep: dispatching claimed before the process started -> unknown with P0 and reconcile; idempotent; newer rows untouched', async () => {
    const x = await approved();
    await withTx(s.t.db, (tx) => claimDispatch(tx, pubActor(x), x.action.id, x.approvalId));
    const claimedAt = (await row(x.action.id)).claimed_at!;
    expect(await sweepDispatching(s.t.db, new Date(claimedAt.getTime() - 1000))).toBe(0);
    expect((await row(x.action.id)).state).toBe('dispatching');
    const started = new Date(claimedAt.getTime() + 1000);
    expect(await sweepDispatching(s.t.db, started)).toBeGreaterThanOrEqual(1);
    expect((await row(x.action.id)).state).toBe('unknown');
    await sweepDispatching(s.t.db, started);
    expect(await notes(x.action.id, 'action.unknown')).toHaveLength(1);
    expect(await jobs('action.reconcile', x.action.id)).toHaveLength(1);
  });
});

describe('review fixes', () => {
  it('ruling 3: a confirm replayed after dispatch_timeout or the boot sweep returns unknown', async () => {
    for (const how of ['timeout', 'sweep'] as const) {
      const x = await approved();
      const body = confirmBody(x.approvalId);
      const claimed = await confirmClaimCommand(s.t.db, pubActor(x), x.action.id, body, {
        hasForgeUserToken: true,
      });
      expect(claimed.body.state).toBe('dispatching');
      if (how === 'timeout') await dispatchTimeout(s.t.db, x.action.id);
      else {
        const claimedAt = (await row(x.action.id)).claimed_at!;
        await sweepDispatching(s.t.db, new Date(claimedAt.getTime() + 1000));
      }
      const before = jira.posts();
      const replay = await confirm(x, body);
      expect(replay.status).toBe(200);
      expect(replay.body).toMatchObject({ state: 'unknown' });
      expect(jira.posts()).toBe(before);
    }
  });

  it('ruling 10: a reconcile job with no usable context still queues n+1 while the action is unknown', async () => {
    const x = await approved();
    jira.dropReplyAfterCreate();
    await confirm(x);
    jira.dropReplyAfterCreate(false);
    await actionReconcile(
      {
        payload: { action_id: x.action.id },
        dedupe_key: `action.reconcile:${x.action.id}:0`,
      } as never,
      { db: s.t.db, registry: EMPTY_CONNECTOR_REGISTRY, cache: s.cache },
    );
    const keys = (await jobs('action.reconcile', x.action.id)).map((j) => j.dedupe_key);
    expect(keys).toContain(`action.reconcile:${x.action.id}:1`);
    expect((await row(x.action.id)).state).toBe('unknown');
  });
});

describe('09 §3.5 Retry-After', () => {
  it('a 429 read pushes the queued n+1 job back by Retry-After (7 s here), never the send', async () => {
    const x = await approved();
    jira.dropReplyAfterCreate();
    await confirm(x);
    jira.dropReplyAfterCreate(false);
    await s.t.db
      .updateTable('action')
      .set({ uncertain_since: new Date(Date.now() - 3_600_000) })
      .where('id', '=', x.action.id)
      .execute();
    jira.failComments(429);
    const t0 = Date.now();
    await actionReconcile(
      {
        payload: { action_id: x.action.id },
        dedupe_key: `action.reconcile:${x.action.id}:0`,
      } as never,
      { db: s.t.db, registry, cache: s.cache },
    );
    const next = (await jobs('action.reconcile', x.action.id)).find(
      (j) => j.dedupe_key === `action.reconcile:${x.action.id}:1`,
    );
    const t1 = Date.now();
    const diag = JSON.stringify({
      reqs: jira.requests.slice(-3),
      base: s.cache.getApiBaseUrl(x.r.installationId!),
      user: !!s.cache.getUser(x.r.installationId!, x.r.publisherAccountId),
      state: (await row(x.action.id)).state,
      t0,
      runAt: next!.run_at.getTime(),
      job: { s: next!.state, e: next!.last_error },
    });
    // The handler stamps run_at = its own now + 7 s, with that now between t0 and t1 (its return).
    // Bounds relative to the handler's run, not a fixed budget that a loaded machine overruns.
    expect(next!.run_at.getTime(), diag).toBeGreaterThanOrEqual(t0 + 7_000);
    expect(next!.run_at.getTime(), diag).toBeLessThanOrEqual(t1 + 7_000);
  });
});

describe('DN-11 token hygiene', () => {
  it('no Forge token in any row after confirm, reconcile and timeout; job payloads are {action_id}', async () => {
    const x = await approved();
    jira.dropReplyAfterCreate();
    await confirm(x);
    jira.dropReplyAfterCreate(false);
    await runJobs();
    await dispatchTimeout(s.t.db, x.action.id);
    await assertNoRowContains(s.t.db, userTokenFor(x.r.publisherAccountId));
    for (const j of await jobs('action.reconcile', x.action.id)) {
      expect(Object.keys(j.payload as object)).toEqual(['action_id']);
    }
  });
});
