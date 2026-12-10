import { createJiraConnector } from '@koinos/connectors';
import { connectorRegistry } from '@koinos/core';
import { personWithPat, roomWithMaster } from '@koinos/testkit';
import { createTestDb, startWebApp, type TestDb, type WebApp } from '@koinos/testkit/web-app';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

let t: TestDb;
let web: WebApp;
beforeAll(async () => {
  t = await createTestDb();
  web = await startWebApp(t, { connectors: connectorRegistry([createJiraConnector()]) });
});
afterAll(async () => {
  await web.close();
  await t.destroy();
});

const key = (): string => `01900000-0000-7000-8000-${crypto.randomUUID().slice(-12)}`;

async function tool(token: string, name: string, args: Record<string, unknown>) {
  const res = await fetch(`${web.url}/mcp`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name, arguments: { command_key: key(), ...args } },
    }),
  });
  const body = (await res.json()) as {
    result?: { structuredContent?: Record<string, unknown> & { error?: { code: string } } };
  };
  return body.result?.structuredContent;
}

describe('INV-12 PAT propose_send success', () => {
  it('proposes as the agent, with no approval row', async () => {
    const room = await roomWithMaster(t.db);
    const suffix = crypto.randomUUID().slice(0, 8);
    await t.db
      .insertInto('forge_installation')
      .values({
        installation_id: `inst-${suffix}`,
        workspace_id: room.workspaceId,
        cloud_id: `cloud-${suffix}`,
        site_url: `https://site-${suffix}.atlassian.net`,
        environment_id: 'env-1',
      })
      .execute();
    const pat = await personWithPat(t.db, { person: room.person });
    const gen = (
      await t.db
        .selectFrom('room')
        .select('control_generation')
        .where('id', '=', room.roomId)
        .executeTakeFirstOrThrow()
    ).control_generation;
    const draft = await tool(pat.token, 'save_draft', {
      room_id: room.roomId,
      control_generation: gen,
      title: 'Comment',
      base_rev_no: 0,
      body: 'Hello Jira',
    });
    const artifactId = String(draft?.artifact_id);
    const out = await tool(pat.token, 'propose_send', {
      artifact_id: artifactId,
      control_generation: gen,
      issue_key: 'CKO-1',
    });
    expect(out?.error).toBeUndefined();
    expect(out?.state).toBe('proposed');
    const actionId = String(out?.action_id);
    const action = await t.db
      .selectFrom('action')
      .select(['state', 'created_by', 'artifact_id'])
      .where('id', '=', actionId)
      .executeTakeFirstOrThrow();
    expect(action).toEqual({ state: 'proposed', created_by: pat.agentId, artifact_id: artifactId });
    const event = await t.db
      .selectFrom('event')
      .select(['actor_principal_id', 'real_principal_id'])
      .where('subject_id', '=', actionId)
      .where('kind', '=', 'action.proposed')
      .executeTakeFirstOrThrow();
    expect(event).toEqual({
      actor_principal_id: pat.agentId,
      real_principal_id: pat.agentId,
    });
    const approvals = await t.db
      .selectFrom('approval')
      .select('id')
      .where('action_id', '=', actionId)
      .execute();
    expect(approvals).toEqual([]);
  });
});
