import {
  approveRevisionCommand,
  connectorRegistry,
  claimRun,
  getArtifact,
  getDecision,
  getHouse,
  postMessageCommand,
  proposeDecisionCommand,
} from '@koinos/core';
import type { Connector } from '@koinos/contracts';
import { roomWithMaster } from '@koinos/testkit';
import {
  claimedRun,
  createTestDb,
  startWebApp,
  type ClaimedRun,
  type TestDb,
  type WebApp,
} from '@koinos/testkit/web-app';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { callTool as call, rpc } from './helpers.js';

let seq = 500;
const callTool = (
  url: string,
  token: string,
  name: string,
  args: Record<string, unknown>,
  id: string | number = ++seq,
) => call(url, token, name, args, id);
const ckey = (): string => `01900000-0000-7000-8000-${crypto.randomUUID().slice(-12)}`;

let t: TestDb;
let web: WebApp;
beforeAll(async () => {
  t = await createTestDb();
  const unused = (): never => {
    throw new Error('the fake connector is never called by a tool');
  };
  const jira: Connector = {
    id: 'jira',
    contractVersion: 1,
    capabilities: unused,
    fingerprint: unused,
    send: unused,
    reconcile: unused,
    read: unused,
  };
  web = await startWebApp(t, { connectors: connectorRegistry([jira]) });
});
afterAll(async () => {
  await web.close();
  await t.destroy();
});

const err = (r: Awaited<ReturnType<typeof callTool>>) =>
  r.body.result?.structuredContent?.error?.code;
const out = (r: Awaited<ReturnType<typeof callTool>>) => r.body.result?.structuredContent;

/** Gives the room's person `decision_authority` by SQL and returns it. */
async function authorityOf(run: ClaimedRun) {
  const p = run.fixture.person;
  const row = await t.db
    .selectFrom('room_member')
    .select('roles')
    .where('room_id', '=', run.fixture.roomId)
    .where('principal_id', '=', p.principalId)
    .executeTakeFirstOrThrow();
  if (!row.roles.includes('decision_authority')) {
    await t.db
      .updateTable('room_member')
      .set({ roles: [...row.roles, 'decision_authority'] })
      .where('room_id', '=', run.fixture.roomId)
      .where('principal_id', '=', p.principalId)
      .execute();
  }
  return p;
}

/** A person-approved head `key` = `value` in the run's room; returns the revision id. */
async function approvedHead(
  run: ClaimedRun,
  key: string,
  expected: number,
  value: string,
  releaseScope: 'room' | 'house' = 'room',
) {
  const p = await authorityOf(run);
  const proposed = await proposeDecisionCommand(t.db, p.actor, run.fixture.roomId, {
    commandKey: ckey(),
    key,
    value,
    rationale: '',
    releaseScope,
    sourceMessageIds: [],
    expectedHeadRevNo: expected,
  });
  await approveRevisionCommand(t.db, p.actor, proposed.body.id, {
    commandKey: ckey(),
    expectedHeadRevNo: expected,
  });
  return proposed.body.id;
}

describe('propose_decision', () => {
  it('proposes a revision labelled with the run and the agent, and tells the authorities (P2)', async () => {
    const run = await claimedRun(t.db);
    const authority = await authorityOf(run);
    const res = await callTool(web.url, run.token, 'propose_decision', {
      key: 'api-style',
      value: 'REST',
      rationale: 'simple',
      expected_head_rev_no: 0,
    });
    expect(err(res)).toBeUndefined();
    const body = out(res) as { revision_id: string; rev_no: number; status: string };
    expect(body).toMatchObject({ rev_no: 1, status: 'proposed' });
    const rev = await t.db
      .selectFrom('decision_revision')
      .selectAll()
      .where('id', '=', body.revision_id)
      .executeTakeFirstOrThrow();
    expect(rev).toMatchObject({
      status: 'proposed',
      proposed_in_run_id: run.runId,
      proposed_by: run.fixture.masterAgentId,
    });
    const decision = await t.db
      .selectFrom('decision')
      .select(['room_id', 'head_rev_no'])
      .where('id', '=', rev.decision_id)
      .executeTakeFirstOrThrow();
    expect(decision).toMatchObject({ room_id: run.fixture.roomId, head_rev_no: 0 });
    const note = await t.db
      .selectFrom('notification')
      .select('priority')
      .where('principal_id', '=', authority.principalId)
      .where('subject_id', '=', body.revision_id)
      .executeTakeFirst();
    expect(note?.priority).toBe(2);
  });

  it('INV-24 the same JSON-RPC id returns the same result and writes once', async () => {
    const run = await claimedRun(t.db);
    const args = { key: 'once', value: 'a', expected_head_rev_no: 0 };
    const first = await callTool(web.url, run.token, 'propose_decision', args, 'p-1');
    const again = await callTool(web.url, run.token, 'propose_decision', args, 'p-1');
    expect(out(again)).toEqual(out(first));
    const rows = await t.db
      .selectFrom('decision_revision')
      .select('id')
      .where('proposed_in_run_id', '=', run.runId)
      .execute();
    expect(rows).toHaveLength(1);
  });

  it('INV-25 a stale expected head is head_moved and writes nothing', async () => {
    const run = await claimedRun(t.db);
    await approvedHead(run, 'db', 0, 'pg');
    const res = await callTool(web.url, run.token, 'propose_decision', {
      key: 'db',
      value: 'mysql',
      expected_head_rev_no: 0,
    });
    expect(err(res)).toBe('head_moved');
    const rows = await t.db
      .selectFrom('decision_revision')
      .select('id')
      .where('proposed_in_run_id', '=', run.runId)
      .execute();
    expect(rows).toHaveLength(0);
  });

  it('rejects unknown fields (a room_id cannot be chosen, INV-06) and a read-only run', async () => {
    const run = await claimedRun(t.db);
    const withRoom = await callTool(web.url, run.token, 'propose_decision', {
      key: 'k',
      value: 'v',
      expected_head_rev_no: 0,
      room_id: crypto.randomUUID(),
    });
    expect(err(withRoom)).toBe('validation_failed');
    await t.db
      .updateTable('run')
      .set({ read_only: true, tool_grant: ['get', 'reply'] })
      .where('id', '=', run.runId)
      .execute();
    const list = await rpc(web.url, run.token, 'tools/list');
    expect(list.body.result?.tools?.map((x) => x.name)).not.toContain('propose_decision');
    const denied = await callTool(web.url, run.token, 'propose_decision', {
      key: 'k',
      value: 'v',
      expected_head_rev_no: 0,
    });
    expect(err(denied)).toBe('forbidden');
  });

  it('no tool approves a decision: authority stays with a person', async () => {
    const run = await claimedRun(t.db);
    const list = await rpc(web.url, run.token, 'tools/list');
    const names = list.body.result?.tools?.map((x) => x.name) ?? [];
    expect(names).toContain('propose_decision');
    expect(names.filter((n) => /approve|decide|reject/.test(n))).toEqual([]);
  });
});

describe('get decision:<id>', () => {
  it('serves a head that is in the manifest and is not_found otherwise', async () => {
    const run = await claimedRun(t.db);
    const head = await approvedHead(run, 'cache', 0, 'redis');
    const decisionId = (
      await t.db
        .selectFrom('decision_revision')
        .select('decision_id')
        .where('id', '=', head)
        .executeTakeFirstOrThrow()
    ).decision_id;
    const outside = await callTool(web.url, run.token, 'get', { ref: `decision:${decisionId}` });
    expect(err(outside)).toBe('not_found');
    await t.db
      .updateTable('manifest')
      .set({ decision_revision_ids: [head] })
      .where('run_id', '=', run.runId)
      .execute();
    const inside = await callTool(web.url, run.token, 'get', { ref: `decision:${decisionId}` });
    expect(err(inside)).toBeUndefined();
    expect(out(inside)).toMatchObject({ kind: 'decision', revision: 1 });
    expect(String(out(inside)?.markdown)).toContain('redis');
    const random = await callTool(web.url, run.token, 'get', {
      ref: `decision:${crypto.randomUUID()}`,
    });
    expect(err(random)).toBe('not_found');
  });
});

describe('INV-25 manifest union', () => {
  it('a run saves a draft with empty based_on while its manifest holds v1; approving v2 marks it stale and holds the send', async () => {
    const run = await claimedRun(t.db);
    const f = run.fixture;
    await t.db
      .insertInto('principal')
      .values({ workspace_id: f.workspaceId, kind: 'system', display_name: 'Koinos' })
      .execute();
    const suffix = crypto.randomUUID().slice(0, 8);
    await t.db
      .insertInto('forge_installation')
      .values({
        installation_id: `inst-${suffix}`,
        workspace_id: f.workspaceId,
        cloud_id: `cloud-${suffix}`,
        site_url: `https://site-${suffix}.atlassian.net`,
        environment_id: 'env-1',
      })
      .execute();
    const v1 = await approvedHead(run, 'layout', 0, 'grid');
    await t.db
      .updateTable('manifest')
      .set({ decision_revision_ids: [v1] })
      .where('run_id', '=', run.runId)
      .execute();
    const saved = out(
      await callTool(web.url, run.token, 'save_draft', {
        title: 'Plan',
        base_rev_no: 0,
        body: 'use the grid',
        based_on_decision_revision_ids: [],
      }),
    ) as { artifact_id: string };
    const sent = out(
      await callTool(web.url, run.token, 'propose_send', {
        artifact_id: saved.artifact_id,
        issue_key: 'CKO-1',
      }),
    ) as { action_id: string };
    const p = f.person;
    const v2 = await proposeDecisionCommand(t.db, p.actor, f.roomId, {
      commandKey: ckey(),
      key: 'layout',
      value: 'flex',
      rationale: '',
      releaseScope: 'room',
      sourceMessageIds: [],
      expectedHeadRevNo: 1,
    });
    await approveRevisionCommand(t.db, p.actor, v2.body.id, {
      commandKey: ckey(),
      expectedHeadRevNo: 1,
    });
    const rev = await t.db
      .selectFrom('artifact_revision')
      .select(['stale', 'based_on_decision_revision_ids'])
      .where('artifact_id', '=', saved.artifact_id)
      .executeTakeFirstOrThrow();
    expect(rev.stale).toBe(true);
    expect(rev.based_on_decision_revision_ids).toContain(v1);
    const view = await getArtifact(t.db, p.actor, saved.artifact_id);
    expect(view.revision.staleBasis).toEqual([
      expect.objectContaining({ key: 'layout', revNo: 1, headRevNo: 2 }),
    ]);
    const holds = await t.db
      .selectFrom('hold')
      .select(['kind', 'state'])
      .where('action_id', '=', sent.action_id)
      .execute();
    expect(holds).toEqual([{ kind: 'stale', state: 'active' }]);
  });
});

describe('S9b read models', () => {
  it('a Home run proposes only into its own Home room', async () => {
    const f = await roomWithMaster(t.db);
    const out = await postMessageCommand(t.db, f.person.actor, f.person.homeRoomId, {
      commandKey: ckey(),
      body: 'what should we decide?',
      addressedIds: [],
    });
    const request = await t.db
      .selectFrom('run')
      .select('id')
      .where('reply_request_id', '=', out.body.replyRequests[0]?.id ?? '')
      .executeTakeFirstOrThrow();
    const claimed = await claimRun(t.db, request.id);
    if (claimed.status !== 'claimed') throw new Error(claimed.status);
    const res = await callTool(web.url, claimed.token, 'propose_decision', {
      key: 'home-note',
      value: 'v',
      expected_head_rev_no: 0,
    });
    expect(err(res)).toBeUndefined();
    const rows = await t.db
      .selectFrom('decision')
      .select('room_id')
      .where('workspace_id', '=', f.workspaceId)
      .execute();
    expect(rows).toEqual([{ room_id: f.person.homeRoomId }]);
  });

  it('viewerCan comes from the commands’ rule: authority all three, the proposer withdraw, others none', async () => {
    const run = await claimedRun(t.db, {
      fixture: await roomWithMaster(t.db, { extraMembers: 2 }),
    });
    const f = run.fixture;
    const [proposer, other] = f.extraMembers;
    if (!proposer || !other) throw new Error('fixture');
    const authority = await authorityOf(run);
    const proposed = await proposeDecisionCommand(t.db, proposer.actor, f.roomId, {
      commandKey: ckey(),
      key: 'who-can',
      value: 'x',
      rationale: '',
      releaseScope: 'room',
      sourceMessageIds: [],
      expectedHeadRevNo: 0,
    });
    const flags = async (actor: typeof authority.actor) =>
      (await getDecision(t.db, actor, proposed.body.decisionId)).revisions[0]?.viewerCan;
    expect(await flags(authority.actor)).toEqual({ approve: true, reject: true, withdraw: true });
    expect(await flags(proposer.actor)).toEqual({ approve: false, reject: false, withdraw: true });
    expect(await flags(other.actor)).toEqual({ approve: false, reject: false, withdraw: false });
  });

  it('GET /houses/:id carries the approved house-scope heads', async () => {
    const run = await claimedRun(t.db);
    await approvedHead(run, 'shared', 0, 'one', 'house');
    await approvedHead(run, 'local', 0, 'two', 'room');
    await t.db
      .insertInto('house_grant')
      .values({
        workspace_id: run.fixture.workspaceId,
        house_id: run.fixture.houseId,
        principal_id: run.fixture.person.principalId,
        level: 'explicit',
        is_admin: false,
      })
      .execute();
    const [stranger] = (
      await roomWithMaster(t.db, { workspaceId: run.fixture.workspaceId, extraMembers: 1 })
    ).extraMembers;
    if (!stranger) throw new Error('fixture');
    // A workspace admin may see the House without a grant, but never its house-scope values (I-1).
    const admin = await getHouse(t.db, { ...stranger.actor, isAdmin: true }, run.fixture.houseId);
    expect(admin.decisionHeads).toEqual([]);
    const house = await getHouse(t.db, run.fixture.person.actor, run.fixture.houseId);
    expect(house.decisionHeads.map((d) => [d.key, d.revNo, d.value])).toEqual([
      ['shared', 1, 'one'],
    ]);
  });
});
