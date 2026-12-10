import { spawn, type ChildProcess } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import { createJiraConnector } from '@koinos/connectors';
import { ActionDto } from '@koinos/contracts';
import { connectorRegistry } from '@koinos/core';
import {
  TEST_APP_ID,
  createFitSigner,
  sendRoom,
  startFakeJira,
  type FakeJira,
  type FitSigner,
} from '@koinos/testkit';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startForgeApp, userTokenFor, type ForgeTestApp } from './forge-helpers.js';
import { api, commandKey, sessionFor } from './helpers.js';

const WEB_DIR = fileURLToPath(new URL('..', import.meta.url));
const MODELS = fileURLToPath(new URL('../../../config/models.fake.yaml', import.meta.url));

let jira: FakeJira;
let signer: FitSigner;
let jwks: Server;
let s: ForgeTestApp;
const children: ChildProcess[] = [];

const freePort = async (): Promise<number> => {
  const probe = createServer();
  await new Promise<void>((r) => probe.listen(0, '127.0.0.1', r));
  const { port } = probe.address() as AddressInfo;
  await new Promise<void>((r) => probe.close(() => r()));
  return port;
};
const until = async (check: () => Promise<boolean> | boolean, ms = 60_000): Promise<void> => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await check()) return;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error('timed out waiting');
};

/** The real `main.ts` as a child process, Forge on, JWKS and Jira served by this test. */
async function startWeb(port: number, jwksUrl: string): Promise<ChildProcess> {
  const child = spawn(process.execPath, ['--conditions=source', '--import', 'tsx', 'src/main.ts'], {
    cwd: WEB_DIR,
    stdio: ['ignore', 'ignore', 'pipe'],
    env: {
      PATH: process.env.PATH ?? '',
      DATABASE_URL: s.t.url,
      KOINOS_PUBLIC_URL: 'http://localhost:5173',
      KOINOS_SERVICE_TOKEN: 'kill-test-service-token',
      KOINOS_COOKIE_SECURE: 'false',
      LOG_LEVEL: 'silent',
      PORT: String(port),
      KOINOS_MODELS_CONFIG: MODELS,
      KOINOS_FAKE_PROVIDER_URL: 'http://127.0.0.1:1',
      KOINOS_FAKE_PROVIDER_KEY: 'unused',
      FORGE_APP_ID: TEST_APP_ID,
      FORGE_JWKS_URL: jwksUrl,
      SystemRoot: process.env.SystemRoot ?? '',
    },
  });
  children.push(child);
  let err = '';
  child.stderr?.on('data', (d: Buffer) => (err += d.toString()));
  child.on('exit', (code) => (err += ' exit=' + String(code)));
  await until(async () => {
    try {
      return (await fetch(`http://127.0.0.1:${port}/readyz`)).status === 200;
    } catch {
      return false;
    }
  }, 90_000).catch((e: unknown) => {
    throw new Error(`web did not start: ${err.slice(0, 400)} (${String(e)})`);
  });
  return child;
}

beforeAll(async () => {
  jira = await startFakeJira();
  jira.setIssue('CKO-1', { summary: 'Demo', status: 'Open', statusCategory: 'new' });
  signer = await createFitSigner();
  jwks = createServer((_req, res) => {
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify(signer.jwks()));
  });
  await new Promise<void>((r) => jwks.listen(0, '127.0.0.1', r));
  // In-process app only for set-up (draft, proposal, approval) on the shared test database.
  s = await startForgeApp(
    { signer, jira, appId: TEST_APP_ID },
    { connectors: connectorRegistry([createJiraConnector()]) },
  );
}, 60_000);
afterAll(async () => {
  for (const c of children) c.kill('SIGKILL');
  await new Promise<void>((r) => jwks.close(() => r()));
  await s.close();
});

describe('INV-17 web killed between claim and connector result', () => {
  it('after restart the action is unknown with a P0 and a reconcile job; Jira saw one POST; the confirm replays as unknown', async () => {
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
      body: { commandKey: commandKey(), controlGeneration: gen, title: 'T', body: 'Kill me' },
    });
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
    const action = ActionDto.parse(proposed.body);
    const fit = { installationId: r.installationId!, accountId: r.publisherAccountId };
    const approve = await s.fit('POST', `/api/v1/actions/${action.id}/approve`, {
      fit,
      body: {
        commandKey: commandKey(),
        artifactRevisionId: action.artifactRevisionId,
        target: action.target,
        audience: action.audience,
      },
    });
    const approvalId = (approve.body as { id: string }).id;

    // Jira holds the POST unanswered.
    jira.hangComments(120_000);
    const port1 = await freePort();
    const first = await startWeb(port1, `http://127.0.0.1:${(jwks.address() as AddressInfo).port}`);
    const body = { commandKey: commandKey(), approvalId };
    const token = await signer.sign({
      installationId: fit.installationId,
      accountId: fit.accountId,
      apiBaseUrl: jira.url,
    });
    const headers = (t: string) => ({
      authorization: `Bearer ${t}`,
      'x-forge-oauth-user': userTokenFor(fit.accountId),
      'content-type': 'application/json',
    });
    const pending = fetch(`http://127.0.0.1:${port1}/api/v1/actions/${action.id}/confirm`, {
      method: 'POST',
      headers: headers(token),
      body: JSON.stringify(body),
    }).catch(() => null);
    await until(() => jira.posts() === 1);
    const claimed = await s.t.db
      .selectFrom('action')
      .select('state')
      .where('id', '=', action.id)
      .executeTakeFirstOrThrow();
    expect(claimed.state).toBe('dispatching');

    first.kill('SIGKILL');
    await pending;
    jira.hangComments(null);

    const port2 = await freePort();
    await startWeb(port2, `http://127.0.0.1:${(jwks.address() as AddressInfo).port}`);
    const after = await s.t.db
      .selectFrom('action')
      .select('state')
      .where('id', '=', action.id)
      .executeTakeFirstOrThrow();
    expect(after.state).toBe('unknown');
    const p0 = await s.t.db
      .selectFrom('notification')
      .select(['priority', 'principal_id'])
      .where('subject_id', '=', action.id)
      .where('kind', '=', 'action.unknown')
      .execute();
    expect(p0).toEqual([{ priority: 0, principal_id: r.publisher.principalId }]);
    const keys = (
      await s.t.db
        .selectFrom('job')
        .select('dedupe_key')
        .where('kind', '=', 'action.reconcile')
        .execute()
    ).map((j) => j.dedupe_key);
    expect(keys).toContain(`action.reconcile:${action.id}:0`);

    // The same confirm key replays the refreshed receipt, never a second POST.
    const replay = await fetch(`http://127.0.0.1:${port2}/api/v1/actions/${action.id}/confirm`, {
      method: 'POST',
      headers: headers(
        await signer.sign({
          installationId: fit.installationId,
          accountId: fit.accountId,
          apiBaseUrl: jira.url,
        }),
      ),
      body: JSON.stringify(body),
    });
    expect(((await replay.json()) as { state: string }).state).toBe('unknown');
    expect(jira.posts()).toBe(1);
  }, 120_000);
});
