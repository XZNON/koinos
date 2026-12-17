import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gatewayRunOutcomes, postMessageCommand, stopRunCommand } from '@koinos/core';
import {
  FAKE_OPENCODE_PATH,
  roomWithMaster,
  startFakeProvider,
  type FakeProvider,
  type RoomWithMaster,
} from '@koinos/testkit';
import {
  claimedRun,
  createTestDb,
  fakeModels,
  startWebApp,
  type TestDb,
  type WebApp,
} from '@koinos/testkit/web-app';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { buildHandlers } from '../src/handlers/index.js';
import { runOnce } from '../src/loop.js';
import { sweepStaleRuns } from '../src/startup-sweep.js';
import { RUN_ENV_KEYS } from '../src/supervisor/env.js';
import { Slots } from '../src/supervisor/slots.js';
import { processSpawner, type SpawnInput, type Spawner } from '../src/supervisor/spawner.js';
import { RunSupervisor } from '../src/supervisor/supervisor.js';

let t: TestDb;
let web: WebApp;
let provider: FakeProvider;
let tmp: string;
beforeAll(async () => {
  t = await createTestDb();
  provider = await startFakeProvider({ answers: ['The plan is to ship on Friday.'] });
  web = await startWebApp(t, { models: fakeModels(provider) });
  tmp = mkdtempSync(join(tmpdir(), 'koinos-turn-'));
});
afterAll(async () => {
  await web.close();
  await provider.close();
  await t.destroy();
  rmSync(tmp, { recursive: true, force: true });
});

const key = (): string => `01900000-0000-7000-8000-${crypto.randomUUID().slice(-12)}`;

interface Harness {
  inflight: Set<Promise<void>>;
  logs: string[];
  spawned: SpawnInput[];
  pids: number[];
  maxLive: () => number;
  step(): Promise<number>;
  drain(): Promise<void>;
  runsRoot: string;
}

function harness(
  options: {
    failLimitsOnce?: boolean;
    slots?: number;
    wallClockMs?: number;
    startTimeoutMs?: number;
  } = {},
): Harness {
  const runsRoot = join(tmp, crypto.randomUUID());
  const slots = new Slots(options.slots ?? 2);
  const logs: string[] = [];
  const spawned: SpawnInput[] = [];
  const pids: number[] = [];
  let failed = false;
  let live = 0;
  let max = 0;
  const spawner: Spawner = (input) => {
    spawned.push(input);
    const proc = processSpawner(input);
    if (proc.pid) pids.push(proc.pid);
    // A run is live from its server's spawn to the server's exit; the client lives inside that.
    if (input.args[0] === 'serve') {
      live++;
      max = Math.max(max, live);
      void proc.exit.then(() => live--);
    }
    return proc;
  };
  const supervisor = new RunSupervisor({
    command: [process.execPath, FAKE_OPENCODE_PATH],
    mcpUrl: `${web.url}/mcp`,
    gatewayUrl: `${web.url}/gateway/v1`,
    runsRoot,
    slots,
    limits: () => {
      if (options.failLimitsOnce && !failed) {
        failed = true;
        throw new Error('no limits');
      }
      return { contextWindow: 32000, maxOutputTokens: 4000 };
    },
    status: async (runId) => {
      const row = await t.db
        .selectFrom('run')
        .select(['state', 'token_revoked_at'])
        .where('id', '=', runId)
        .executeTakeFirst();
      return row ? { state: row.state, tokenRevoked: row.token_revoked_at !== null } : null;
    },
    wallClockMs: options.wallClockMs ?? 20_000,
    startTimeoutMs: options.startTimeoutMs ?? 20_000,
    pollMs: 100,
    stopTimings: { termGraceMs: 500, exitWaitMs: 3_000 },
    spawner,
    isolate: false,
    log: (line, fields) => logs.push(JSON.stringify({ line, ...fields })),
  });
  const inflight = new Set<Promise<void>>();
  const handlers = buildHandlers({
    supervisor,
    slots,
    wallClockSeconds: Math.ceil((options.wallClockMs ?? 20_000) / 1000),
    contextTokens: () => undefined,
    deferMs: 100,
    routeOf: async (d, runId) =>
      (
        await d
          .selectFrom('run as r')
          .innerJoin('agent_definition as a', 'a.id', 'r.agent_definition_id')
          .select('a.model_route')
          .where('r.id', '=', runId)
          .executeTakeFirstOrThrow()
      ).model_route,
    stop: (runId) => supervisor.stop(runId, 'wall_clock'),
    inflight,
    log: (line, fields) => logs.push(JSON.stringify({ line, ...fields })),
  });
  return {
    inflight,
    logs,
    spawned,
    pids,
    maxLive: () => max,
    runsRoot,
    step: () =>
      runOnce({
        db: t.db,
        concurrency: 4,
        handlers,
        heartbeatPath: join(tmp, 'heartbeat'),
      }),
    drain: async () => {
      await Promise.all([...inflight]);
    },
  };
}

async function mention(f: RoomWithMaster, text: string) {
  const out = await postMessageCommand(t.db, f.person.actor, f.roomId, {
    commandKey: key(),
    body: text,
    addressedIds: [f.masterAgentId],
  });
  const request = out.body.replyRequests[0];
  const run = await t.db
    .selectFrom('run')
    .select('id')
    .where('reply_request_id', '=', request?.id ?? '')
    .executeTakeFirstOrThrow();
  return { requestId: request?.id ?? '', runId: run.id, messageId: out.body.message.id };
}

const runRow = (id: string) =>
  t.db.selectFrom('run').selectAll().where('id', '=', id).executeTakeFirstOrThrow();
const requestState = async (id: string) =>
  (
    await t.db
      .selectFrom('reply_request')
      .select('state')
      .where('id', '=', id)
      .executeTakeFirstOrThrow()
  ).state;

/** Runs the loop until the run is over (deferred jobs need another iteration). */
async function untilEnded(h: Harness, runId: string): Promise<void> {
  for (let i = 0; i < 100; i++) {
    await h.step();
    await h.drain();
    if (!['queued', 'starting', 'running'].includes((await runRow(runId)).state)) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('run did not end');
}

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

describe('agent turn, end to end with the fake OpenCode and fake provider', () => {
  afterEach(() => {
    provider.requests.length = 0;
  });

  it('a mention → request answered, the reply attached to the question, the run completed, the run dir deleted', async () => {
    const f = await roomWithMaster(t.db);
    const { requestId, runId, messageId } = await mention(f, 'what is the plan?');
    const h = harness();
    await untilEnded(h, runId);
    expect((await runRow(runId)).state).toBe('completed');
    expect(await requestState(requestId)).toBe('answered');
    const reply = await t.db
      .selectFrom('message')
      .selectAll()
      .where('run_id', '=', runId)
      .executeTakeFirstOrThrow();
    expect(reply).toMatchObject({
      room_id: f.roomId,
      reply_to_id: messageId,
      body: 'The plan is to ship on Friday.',
    });
    expect(existsSync(join(h.runsRoot, runId))).toBe(false);
    expect(provider.requests).toHaveLength(1);
    expect(provider.requests[0]).toMatchObject({ model: 'fake-model-1', hasTemperature: false });
  });

  it('INV-27 the child gets exactly the allowlisted environment', async () => {
    const f = await roomWithMaster(t.db);
    const { runId } = await mention(f, 'env check');
    const h = harness();
    await untilEnded(h, runId);
    // #126: a server first, then the client pointed at it; each gets only its own password variable.
    expect(h.spawned.map((p) => p.args[0])).toEqual(['serve', 'run']);
    const [server, client] = h.spawned;
    const base = RUN_ENV_KEYS.filter((k) => !k.includes('PASSWORD'));
    expect(Object.keys(server?.env ?? {}).sort()).toEqual(
      [...base, 'OPENCODE_SERVER_PASSWORD'].sort(),
    );
    expect(Object.keys(client?.env ?? {}).sort()).toEqual([...base, 'OPENCODE_PASSWORD'].sort());
    expect(client?.args.slice(0, 2)).toEqual(['run', '--server']);
    expect(client?.args.slice(3, 7)).toEqual([
      '--format',
      'json',
      '--model',
      'koinos/turns.default',
    ]);
  });

  it('INV-30 after the run ends, its token gets 401 from /mcp and /gateway', async () => {
    const f = await roomWithMaster(t.db);
    const { runId } = await mention(f, 'token check');
    const h = harness();
    await untilEnded(h, runId);
    const run = await runRow(runId);
    expect(run.token_revoked_at).not.toBeNull();
    // The token itself is gone with the process; mint-free check: a claimed-then-ended run rejects its token.
    const other = await claimedRun(t.db);
    await t.db
      .updateTable('run')
      .set({ state: 'completed', token_revoked_at: new Date(), ended_at: new Date() })
      .where('id', '=', other.runId)
      .execute();
    const mcp = await fetch(`${web.url}/mcp`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        authorization: `Bearer ${other.token}`,
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    });
    const gateway = await fetch(`${web.url}/gateway/v1/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${other.token}` },
      body: JSON.stringify({ model: 'turns.default', messages: [] }),
    });
    expect([mcp.status, gateway.status]).toEqual([401, 401]);
  });

  it('exit 0 with no reply → declined', async () => {
    const f = await roomWithMaster(t.db);
    const { requestId, runId } = await mention(f, 'say nothing [fake:noreply]');
    await untilEnded(harness(), runId);
    expect((await runRow(runId)).state).toBe('completed');
    expect(await requestState(requestId)).toBe('declined');
  });

  it('a non-zero exit → failed(nonzero_exit) and the request failed', async () => {
    const f = await roomWithMaster(t.db);
    const { requestId, runId } = await mention(f, 'crash [fake:exit=3]');
    await untilEnded(harness(), runId);
    const run = await runRow(runId);
    expect([run.state, run.error]).toEqual(['failed', 'nonzero_exit']);
    expect(run.token_revoked_at).not.toBeNull();
    expect(await requestState(requestId)).toBe('failed');
  });

  it('no bridge contact within the injected timeout → failed(start_timeout), and the process is gone', async () => {
    const f = await roomWithMaster(t.db);
    const { runId } = await mention(f, 'never connect [fake:silent]');
    const h = harness({ startTimeoutMs: 600 });
    await untilEnded(h, runId);
    const run = await runRow(runId);
    expect([run.state, run.error]).toEqual(['failed', 'start_timeout']);
    // Server and client: neither is left running.
    expect(h.pids).toHaveLength(2);
    for (const pid of h.pids) expect(alive(pid)).toBe(false);
  });

  it('the injected wall clock → failed(wall_clock)', async () => {
    const f = await roomWithMaster(t.db);
    const { runId } = await mention(f, 'run forever [fake:hang]');
    const h = harness({ wallClockMs: 1_000 });
    await untilEnded(h, runId);
    const run = await runRow(runId);
    expect([run.state, run.error]).toEqual(['failed', 'wall_clock']);
    expect(h.pids).toHaveLength(2);
    for (const pid of h.pids) expect(alive(pid)).toBe(false);
  });

  it('never more than the slot count of live runs', async () => {
    const fixtures = await Promise.all([1, 2, 3].map(() => roomWithMaster(t.db)));
    const runs = await Promise.all(fixtures.map((f) => mention(f, 'parallel')));
    const h = harness({ slots: 1 });
    for (let i = 0; i < 200; i++) {
      await h.step();
      await h.drain();
      const states = await Promise.all(runs.map((r) => runRow(r.runId)));
      if (states.every((s) => s.state === 'completed')) break;
      await new Promise((r) => setTimeout(r, 120));
    }
    expect(h.maxLive()).toBe(1);
    for (const r of runs) expect(await requestState(r.requestId)).toBe('answered');
  });

  it('the supervisor log has no message text and no token', async () => {
    const f = await roomWithMaster(t.db);
    const { runId } = await mention(f, 'MESSAGE-TEXT-MARKER');
    const h = harness();
    await untilEnded(h, runId);
    const all = h.logs.join('\n');
    expect(all).toContain('run process exited');
    expect(all).not.toContain('MESSAGE-TEXT-MARKER');
    expect(all).not.toContain('Friday');
    expect(all).not.toMatch(/kr_/);
    expect(readdirSync(h.runsRoot)).toEqual([]);
  });

  it('a throw while preparing a run releases its slot', async () => {
    const f = await roomWithMaster(t.db);
    const { runId } = await mention(f, 'prep fails');
    const h = harness({ slots: 1, failLimitsOnce: true });
    await untilEnded(h, runId);
    expect((await runRow(runId)).state).toBe('failed');
    const g = await roomWithMaster(t.db);
    const next = await mention(g, 'after the failure');
    await untilEnded(h, next.runId);
    expect((await runRow(next.runId)).state).toBe('completed');
  });

  it('INV-30 startup sweep: a run left running → failed(worker_restart), token revoked', async () => {
    const run = await claimedRun(t.db);
    await t.db.updateTable('run').set({ state: 'running' }).where('id', '=', run.runId).execute();
    expect(await sweepStaleRuns(t.db)).toBeGreaterThanOrEqual(1);
    const row = await runRow(run.runId);
    expect([row.state, row.error]).toEqual(['failed', 'worker_restart']);
    expect(row.token_revoked_at).not.toBeNull();
    expect(await requestState(run.requestId)).toBe('failed');
  });
});

async function untilRunning(h: Harness, runId: string): Promise<void> {
  for (let i = 0; i < 100; i++) {
    await h.step();
    if ((await runRow(runId)).state === 'running') return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('run did not start');
}

describe('S7b: stopping a reply run', () => {
  it('POST /runs/:id/stop on a live reply run revokes the token; the exit ends it stopped and its request failed', async () => {
    const f = await roomWithMaster(t.db);
    const { requestId, runId } = await mention(f, 'hang please [fake:hang]');
    const h = harness();
    await untilRunning(h, runId);
    const out = await stopRunCommand(t.db, f.person.actor, runId, { commandKey: key() });
    expect(out.status).toBe(202);
    expect((await runRow(runId)).token_revoked_at).not.toBeNull();
    await untilEnded(h, runId);
    await h.drain();
    expect(await runRow(runId)).toMatchObject({ state: 'stopped' });
    expect(await requestState(requestId)).toBe('failed');
  });

  it('a gateway kill-switch refusal still ends the reply run failed(kill_switch); the later exit is a no-op', async () => {
    const f = await roomWithMaster(t.db);
    const { requestId, runId } = await mention(f, 'hang please [fake:hang]');
    const h = harness();
    await untilRunning(h, runId);
    await gatewayRunOutcomes(t.db).refuse(runId, 'kill_switch');
    await untilEnded(h, runId);
    await h.drain();
    expect(await runRow(runId)).toMatchObject({ state: 'failed', error: 'kill_switch' });
    expect(await requestState(requestId)).toBe('failed');
  });
});
