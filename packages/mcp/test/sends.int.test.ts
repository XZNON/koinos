import { connectorRegistry } from '@koinos/core';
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

let seq = 100;
/** A fresh JSON-RPC id per call unless the test pins one (the id is the idempotency key, INV-24). */
const callTool = (
  url: string,
  token: string,
  name: string,
  args: Record<string, unknown>,
  id: string | number = ++seq,
) => call(url, token, name, args, id);

let t: TestDb;
let web: WebApp;
let bare: WebApp;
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
  bare = await startWebApp(t);
});
afterAll(async () => {
  await web.close();
  await bare.close();
  await t.destroy();
});

const err = (r: Awaited<ReturnType<typeof callTool>>) =>
  r.body.result?.structuredContent?.error?.code;

async function withInstallation(workspaceId: string): Promise<void> {
  const suffix = crypto.randomUUID().slice(0, 8);
  await t.db
    .insertInto('forge_installation')
    .values({
      installation_id: `inst-${suffix}`,
      workspace_id: workspaceId,
      cloud_id: `cloud-${suffix}`,
      site_url: `https://site-${suffix}.atlassian.net`,
      environment_id: 'env-1',
    })
    .execute();
}

/** An approved decision (one revision) in `roomId`. */
async function decisionIn(
  workspaceId: string,
  roomId: string,
  by: string,
  scope: 'room' | 'house' = 'room',
): Promise<string> {
  const d = await t.db
    .insertInto('decision')
    .values({
      workspace_id: workspaceId,
      room_id: roomId,
      key: `k-${crypto.randomUUID().slice(0, 8)}`,
      release_scope: scope,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  const r = await t.db
    .insertInto('decision_revision')
    .values({
      decision_id: d.id,
      rev_no: 1,
      value: 'v',
      proposed_by: by,
      status: 'approved',
      decided_by: by,
      decided_at: new Date(),
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  return r.id;
}

async function draftOf(run: ClaimedRun, app: WebApp = web) {
  const out = await callTool(app.url, run.token, 'save_draft', {
    title: 'Plan',
    base_rev_no: 0,
    body: 'Hello team',
  });
  return out.body.result?.structuredContent as { artifact_id: string; rev_no: number } & {
    error?: unknown;
  };
}

describe('save_draft', () => {
  it('stores declared ∪ manifest ∪ carried sources, labelled with the run and the agent', async () => {
    const run = await claimedRun(t.db);
    const f = run.fixture;
    const manifestRev = await decisionIn(f.workspaceId, f.roomId, f.person.principalId);
    const declaredRev = await decisionIn(f.workspaceId, f.roomId, f.person.principalId);
    const carriedRev = await decisionIn(f.workspaceId, f.roomId, f.person.principalId);
    await t.db
      .updateTable('manifest')
      .set({ decision_revision_ids: [manifestRev] })
      .where('run_id', '=', run.runId)
      .execute();
    const first = await callTool(web.url, run.token, 'save_draft', {
      title: 'Plan',
      base_rev_no: 0,
      body: 'v1',
      based_on_decision_revision_ids: [carriedRev],
    });
    const created = first.body.result?.structuredContent as { artifact_id: string };
    const second = await callTool(web.url, run.token, 'save_draft', {
      artifact_id: created.artifact_id,
      base_rev_no: 1,
      body: 'v2',
      based_on_decision_revision_ids: [declaredRev],
    });
    expect(second.body.result?.structuredContent).toMatchObject({ rev_no: 2, stale: false });
    const rev = await t.db
      .selectFrom('artifact_revision')
      .selectAll()
      .where('artifact_id', '=', created.artifact_id)
      .where('rev_no', '=', 2)
      .executeTakeFirstOrThrow();
    expect([...rev.based_on_decision_revision_ids].sort()).toEqual(
      [manifestRev, declaredRev, carriedRev].sort(),
    );
    expect(rev.run_id).toBe(run.runId);
    expect(rev.author_principal_id).toBe(f.masterAgentId);
  });

  it('I-1 a declared source the room cannot read is not_found, and nothing is saved', async () => {
    const run = await claimedRun(t.db);
    const other = await roomWithMaster(t.db, {
      workspaceId: run.fixture.workspaceId,
      private: true,
      name: 'Backend',
    });
    const secret = await decisionIn(other.workspaceId, other.roomId, other.person.principalId);
    const out = await callTool(web.url, run.token, 'save_draft', {
      title: 'Leak',
      base_rev_no: 0,
      body: 'x',
      based_on_decision_revision_ids: [secret],
    });
    expect(err(out)).toBe('not_found');
    const rows = await t.db
      .selectFrom('artifact')
      .select('id')
      .where('room_id', '=', run.fixture.roomId)
      .execute();
    expect(rows).toHaveLength(0);
    // The same decision released to the House is readable (the House is shared by the two rooms).
    const houseWide = await decisionIn(
      run.fixture.workspaceId,
      run.fixture.roomId,
      run.fixture.person.principalId,
      'house',
    );
    const ok = await callTool(web.url, run.token, 'save_draft', {
      title: 'Fine',
      base_rev_no: 0,
      body: 'x',
      based_on_decision_revision_ids: [houseWide],
    });
    expect(err(ok)).toBeUndefined();
  });

  it('a read-only run is forbidden and its tools/list omits the send tools', async () => {
    const run = await claimedRun(t.db);
    await t.db
      .updateTable('run')
      .set({ read_only: true, tool_grant: ['get', 'reply'] })
      .where('id', '=', run.runId)
      .execute();
    const list = await rpc(web.url, run.token, 'tools/list');
    const names = list.body.result?.tools?.map((x) => x.name) ?? [];
    expect(names).not.toContain('save_draft');
    expect(names).not.toContain('propose_send');
    const out = await callTool(web.url, run.token, 'save_draft', {
      title: 'x',
      base_rev_no: 0,
      body: 'x',
    });
    expect(err(out)).toBe('forbidden');
  });

  it('an agent has no approve or confirm tool (INV-12)', async () => {
    const run = await claimedRun(t.db);
    const list = await rpc(web.url, run.token, 'tools/list');
    const names = list.body.result?.tools?.map((x) => x.name) ?? [];
    expect(names).toEqual(expect.arrayContaining(['save_draft', 'propose_send']));
    expect(names.filter((n) => /approve|confirm/.test(n))).toEqual([]);
    const out = await callTool(web.url, run.token, 'approve_send', {});
    expect(err(out)).toBe('forbidden');
  });

  it('a stale control generation is stale_generation (INV-22)', async () => {
    const run = await claimedRun(t.db);
    await t.db
      .updateTable('room')
      .set((eb) => ({ control_generation: eb('control_generation', '+', 1) }))
      .where('id', '=', run.fixture.roomId)
      .execute();
    const out = await callTool(web.url, run.token, 'save_draft', {
      title: 'x',
      base_rev_no: 0,
      body: 'x',
    });
    expect(err(out)).toBe('stale_generation');
  });

  it('a base_rev_no that is not the head is head_moved', async () => {
    const run = await claimedRun(t.db);
    const d = await draftOf(run);
    const out = await callTool(web.url, run.token, 'save_draft', {
      artifact_id: d.artifact_id,
      base_rev_no: 3,
      body: 'again',
    });
    expect(err(out)).toBe('head_moved');
  });

  it("another room's draft is not_found for a run (INV-05)", async () => {
    const a = await claimedRun(t.db);
    const b = await claimedRun(t.db);
    const theirs = await draftOf(b);
    const out = await callTool(web.url, a.token, 'save_draft', {
      artifact_id: theirs.artifact_id,
      base_rev_no: 1,
      body: 'x',
    });
    expect(err(out)).toBe('not_found');
  });

  it('INV-24 the same JSON-RPC id gives the same result and one artifact', async () => {
    const run = await claimedRun(t.db);
    const args = { title: 'Once', base_rev_no: 0, body: 'x' };
    const one = await callTool(web.url, run.token, 'save_draft', args, 'c-1');
    const two = await callTool(web.url, run.token, 'save_draft', args, 'c-1');
    expect(two.body.result?.structuredContent).toEqual(one.body.result?.structuredContent);
    const rows = await t.db
      .selectFrom('artifact')
      .select('id')
      .where('room_id', '=', run.fixture.roomId)
      .execute();
    expect(rows).toHaveLength(1);
  });
});

describe('propose_send', () => {
  it('proposes an action at the head with no holds and never approves it', async () => {
    const run = await claimedRun(t.db);
    await withInstallation(run.fixture.workspaceId);
    const d = await draftOf(run);
    const out = await callTool(web.url, run.token, 'propose_send', {
      artifact_id: d.artifact_id,
      issue_key: 'CKO-1',
    });
    expect(out.body.result?.structuredContent).toMatchObject({ state: 'proposed', holds: [] });
    const id = (out.body.result?.structuredContent as { action_id: string }).action_id;
    const action = await t.db
      .selectFrom('action')
      .selectAll()
      .where('id', '=', id)
      .executeTakeFirstOrThrow();
    expect(action).toMatchObject({ state: 'proposed', created_by: run.fixture.masterAgentId });
    const approvals = await t.db
      .selectFrom('approval')
      .select('id')
      .where('action_id', '=', id)
      .execute();
    expect(approvals).toHaveLength(0);
  });

  it('without a connector or installation it is connector_unavailable (C-4)', async () => {
    const run = await claimedRun(t.db);
    const d = await draftOf(run);
    const noInstall = await callTool(web.url, run.token, 'propose_send', {
      artifact_id: d.artifact_id,
      issue_key: 'CKO-1',
    });
    expect(err(noInstall)).toBe('connector_unavailable');
    await withInstallation(run.fixture.workspaceId);
    const noConnector = await callTool(bare.url, run.token, 'propose_send', {
      artifact_id: d.artifact_id,
      issue_key: 'CKO-1',
    });
    expect(err(noConnector)).toBe('connector_unavailable');
  });

  it('a Home run does not have propose_send in its tool list', async () => {
    const run = await claimedRun(t.db);
    await t.db
      .updateTable('run')
      .set({ tool_grant: ['get', 'reply', 'save_draft', 'propose_decision'] })
      .where('id', '=', run.runId)
      .execute();
    const list = await rpc(web.url, run.token, 'tools/list');
    const names = list.body.result?.tools?.map((x) => x.name) ?? [];
    expect(names).not.toContain('propose_send');
    const d = await draftOf(run);
    const out = await callTool(web.url, run.token, 'propose_send', {
      artifact_id: d.artifact_id,
      issue_key: 'CKO-1',
    });
    expect(err(out)).toBe('forbidden');
  });

  it('a stale control generation is stale_generation', async () => {
    const run = await claimedRun(t.db);
    await withInstallation(run.fixture.workspaceId);
    const d = await draftOf(run);
    await t.db
      .updateTable('room')
      .set((eb) => ({ control_generation: eb('control_generation', '+', 1) }))
      .where('id', '=', run.fixture.roomId)
      .execute();
    const out = await callTool(web.url, run.token, 'propose_send', {
      artifact_id: d.artifact_id,
      issue_key: 'CKO-1',
    });
    expect(err(out)).toBe('stale_generation');
  });
});
