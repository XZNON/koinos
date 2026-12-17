import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  claimRun,
  createTaskCommand,
  markAttemptUnresolved,
  markRunReady,
  requestAttemptStop,
} from '@koinos/core';
import { withTx } from '@koinos/db';
import {
  FAKE_OPENCODE_PATH,
  startFakeProvider,
  taskRoom,
  type FakeProvider,
  type TaskRoom,
} from '@koinos/testkit';
import {
  createTestDb,
  fakeModels,
  startWebApp,
  type TestDb,
  type WebApp,
} from '@koinos/testkit/web-app';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildHandlers } from '../src/handlers/index.js';
import { runOnce } from '../src/loop.js';
import { sweepStaleRuns } from '../src/startup-sweep.js';
import { Slots } from '../src/supervisor/slots.js';
import { processSpawner, type Spawner } from '../src/supervisor/spawner.js';
import { runWatchdogHandler } from '../src/handlers/run-watchdog.js';
import { Readable } from 'node:stream';
import { RunSupervisor } from '../src/supervisor/supervisor.js';

let t: TestDb;
let web: WebApp;
let provider: FakeProvider;
let tmp: string;
let r: TaskRoom;
beforeAll(async () => {
  t = await createTestDb();
  provider = await startFakeProvider({ answers: ['ok'] });
  web = await startWebApp(t, { models: fakeModels(provider) });
  tmp = mkdtempSync(join(tmpdir(), 'koinos-recovery-'));
  r = await taskRoom(t.db);
});
afterAll(async () => {
  await web.close();
  await provider.close();
  await t.destroy();
  rmSync(tmp, { recursive: true, force: true });
});

const key = (): string => `01900000-0000-7000-8000-${crypto.randomUUID().slice(-12)}`;

function harness(
  opts: {
    spawner?: Spawner;
    onStopUnconfirmed?: (runId: string) => void;
    mcpConnected?: () => Promise<boolean>;
  } = {},
) {
  const slots = new Slots(3);
  const supervisor = new RunSupervisor({
    command: [process.execPath, FAKE_OPENCODE_PATH],
    mcpUrl: `${web.url}/mcp`,
    gatewayUrl: `${web.url}/gateway/v1`,
    runsRoot: join(tmp, crypto.randomUUID()),
    slots,
    limits: () => ({ contextWindow: 32000, maxOutputTokens: 4000 }),
    status: async (runId) => {
      const row = await t.db
        .selectFrom('run')
        .select(['state', 'token_revoked_at'])
        .where('id', '=', runId)
        .executeTakeFirst();
      return row ? { state: row.state, tokenRevoked: row.token_revoked_at !== null } : null;
    },
    wallClockMs: 20_000,
    startTimeoutMs: 20_000,
    pollMs: 100,
    stopTimings: { termGraceMs: 500, exitWaitMs: 3_000 },
    spawner: opts.spawner ?? processSpawner,
    ...(opts.mcpConnected ? { mcpConnected: opts.mcpConnected } : {}),
    ...(opts.onStopUnconfirmed ? { onStopUnconfirmed: opts.onStopUnconfirmed } : {}),
    isolate: false,
    log: () => {},
  });
  const inflight = new Set<Promise<void>>();
  const handlers = buildHandlers({
    supervisor,
    slots,
    wallClockSeconds: 20,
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
    log: () => {},
  });
  return async (wait = true) => {
    await runOnce({ db: t.db, concurrency: 4, handlers, heartbeatPath: join(tmp, 'heartbeat') });
    if (wait) await Promise.all([...inflight]);
  };
}

async function createTask(title: string) {
  const room = await t.db
    .selectFrom('room')
    .select('control_generation')
    .where('id', '=', r.roomId)
    .executeTakeFirstOrThrow();
  const out = await createTaskCommand(t.db, r.person.actor, r.roomId, {
    commandKey: key(),
    controlGeneration: room.control_generation,
    kind: 'verify',
    title,
    brief: 'Check it',
    expectedResult: 'A finding',
    completionRequires: ['work'],
    dependsOn: [],
    assigneeId: r.qaAgentId,
  });
  return out.body.id;
}

const taskRow = (id: string) =>
  t.db.selectFrom('task').selectAll().where('id', '=', id).executeTakeFirstOrThrow();
const attempts = (id: string) =>
  t.db.selectFrom('attempt').selectAll().where('task_id', '=', id).orderBy('attempt_no').execute();
const sleep = (ms: number) => new Promise((res) => setTimeout(res, ms));

async function until(
  step: (wait?: boolean) => Promise<void>,
  done: () => Promise<boolean>,
  tries = 150,
) {
  for (let i = 0; i < tries; i++) {
    await step(false);
    if (await done()) return;
    await sleep(100);
  }
  throw new Error('condition not reached');
}

describe('INV-20: a failing internal attempt restarts once, then escalates', () => {
  it('fake OpenCode exit 1 twice: attempt 1 and 2 failed with evidence, no attempt 3, task.escalated', async () => {
    const id = await createTask('Crash [fake:noreply][fake:exit=1]');
    const step = harness();
    await until(step, async () => (await taskRow(id)).status === 'recovering');
    const list = await attempts(id);
    expect(list.map((a) => [a.attempt_no, a.state, a.outcome])).toEqual([
      [1, 'ended', 'failed'],
      [2, 'ended', 'failed'],
    ]);
    expect(list[0]?.stop_evidence).toMatch(/^exit:1 token_revoked_at:/);
    expect(await taskRow(id)).toMatchObject({ restart_count: 1, current_attempt_no: 2 });
    const escalated = await t.db
      .selectFrom('event')
      .select('id')
      .where('kind', '=', 'task.escalated')
      .where('subject_id', '=', id)
      .execute();
    expect(escalated).toHaveLength(1);
    const starts = await t.db
      .selectFrom('event')
      .select('id')
      .where('kind', '=', 'attempt.created')
      .where('subject_id', '=', id)
      .execute();
    expect(starts).toHaveLength(2);
  });
});

describe('INV-20: a person stop is confirmed by the process exit', () => {
  it('stop → stopping, token revoked, SIGTERM exit → ended(stopped) with evidence and one late result', async () => {
    const id = await createTask('Hang [fake:say=halfway there][fake:hang]');
    // The attempt turns `running` when the bridge is first contacted, before the child prints its
    // text. A stop sent in that gap leaves no output to keep, so wait until the text was seen.
    let said = false;
    const step = harness({
      spawner: (input) => {
        const proc = processSpawner(input);
        proc.stdout.on('data', (chunk: Buffer | string) => {
          if (chunk.toString().includes('halfway there')) said = true;
        });
        return proc;
      },
    });
    await until(step, async () => (await attempts(id))[0]?.state === 'running' && said, 60);
    await withTx(t.db, (tx) =>
      requestAttemptStop(tx, r.workspaceId, id, 1, {
        principalId: r.person.actor.principalId,
        realPrincipalId: r.person.actor.principalId,
      }),
    );
    expect((await attempts(id))[0]?.stop_requested_at).not.toBeNull();
    await until(step, async () => (await attempts(id))[0]?.state === 'ended', 100);
    const [one] = await attempts(id);
    expect(one).toMatchObject({ outcome: 'stopped' });
    expect(one?.stop_evidence).toMatch(/^exit:(SIGTERM|1) token_revoked_at:/);
    expect(await taskRow(id)).toMatchObject({ status: 'recovering', restart_count: 0 });
    expect(await attempts(id)).toHaveLength(1);
    const late = await t.db
      .selectFrom('event')
      .select('payload')
      .where('kind', '=', 'attempt.late_result')
      .where('subject_id', '=', id)
      .execute();
    expect(late).toHaveLength(1);
    expect((late[0]?.payload as { text: string }).text).toContain('halfway there');
  });
});

describe('worker restart sweep', () => {
  it('leaves no live run, every token revoked; a running attempt recovers, a stopping one stays stopped', async () => {
    const running = await createTask('Sweep one');
    const stopping = await createTask('Sweep two');
    for (const id of [running, stopping]) {
      const run = await t.db
        .selectFrom('run')
        .select('id')
        .where('task_id', '=', id)
        .executeTakeFirstOrThrow();
      const claimed = await claimRun(t.db, run.id);
      if (claimed.status !== 'claimed') throw new Error(claimed.status);
      await markRunReady(t.db, run.id);
    }
    await withTx(t.db, (tx) =>
      requestAttemptStop(tx, r.workspaceId, stopping, 1, {
        principalId: r.person.actor.principalId,
        realPrincipalId: r.person.actor.principalId,
      }),
    );
    expect(await sweepStaleRuns(t.db)).toBeGreaterThanOrEqual(2);
    const live = await t.db
      .selectFrom('run')
      .select('id')
      .where('state', 'in', ['starting', 'running', 'paused_provider'])
      .execute();
    expect(live).toHaveLength(0);
    const unrevoked = await t.db
      .selectFrom('run')
      .select('id')
      .where('state', 'in', ['completed', 'failed', 'stopped'])
      .where('token_revoked_at', 'is', null)
      .execute();
    expect(unrevoked).toHaveLength(0);
    expect((await attempts(running))[0]).toMatchObject({ outcome: 'failed' });
    expect((await taskRow(running)).current_attempt_no).toBe(2);
    expect((await attempts(stopping))[0]).toMatchObject({
      outcome: 'stopped',
      stop_evidence: 'worker_restart',
    });
    expect(await attempts(stopping)).toHaveLength(1);
  });
});

type Exit = { code: number | null; signal: string | null };

describe('review fixes: watchdog stop order and the unresolved path', () => {
  async function runningRun(title: string) {
    const id = await createTask(title);
    const run = await t.db
      .selectFrom('run')
      .select('id')
      .where('task_id', '=', id)
      .executeTakeFirstOrThrow();
    const claimed = await claimRun(t.db, run.id);
    if (claimed.status !== 'claimed') throw new Error(claimed.status);
    await markRunReady(t.db, run.id);
    return { id, runId: run.id };
  }
  const watchdog = (stop: () => Promise<Exit | null>) => runWatchdogHandler({ stop });
  const job = (runId: string) => ({ payload: { runId } }) as never;

  it('wall clock: no observed exit leaves the attempt unresolved with the token revoked, no restart', async () => {
    const { id, runId } = await runningRun('Watchdog null');
    await watchdog(() => Promise.resolve(null))({ db: t.db, job: job(runId) });
    expect((await attempts(id))[0]?.state).toBe('unresolved');
    expect(await attempts(id)).toHaveLength(1);
    const run = await t.db
      .selectFrom('run')
      .select('token_revoked_at')
      .where('id', '=', runId)
      .executeTakeFirstOrThrow();
    expect(run.token_revoked_at).not.toBeNull();
    expect((await taskRow(id)).status).toBe('recovering');
  });

  it('wall clock: the run ends from the observed exit, after the stop', async () => {
    const { id, runId } = await runningRun('Watchdog exit');
    await watchdog(() => Promise.resolve({ code: null, signal: 'SIGTERM' }))({
      db: t.db,
      job: job(runId),
    });
    const [one] = await attempts(id);
    expect(one).toMatchObject({ outcome: 'failed' });
    expect(one?.stop_evidence).toMatch(/^exit:SIGTERM/);
    expect((await taskRow(id)).current_attempt_no).toBe(2);
  });

  it('a process that never exits goes unresolved, and its late exit confirms stopped', async () => {
    let release: (e: Exit) => void = () => {};
    const exit = new Promise<Exit>((res) => {
      release = res;
    });
    const stdout = new Readable({ read() {} });
    const spawner: Spawner = () => ({ pid: 1, stdout, exit, signal: () => {} });
    const unconfirmed: string[] = [];
    const step = harness({
      spawner,
      onStopUnconfirmed: (runId) => {
        unconfirmed.push(runId);
        void withTx(t.db, (tx) => markAttemptUnresolved(tx, runId));
      },
    });
    const id = await createTask('Never exits');
    await until(step, async () => {
      const row = await t.db
        .selectFrom('run')
        .select('state')
        .where('task_id', '=', id)
        .executeTakeFirst();
      return row?.state === 'starting';
    });
    const run = await t.db
      .selectFrom('run')
      .select('id')
      .where('task_id', '=', id)
      .executeTakeFirstOrThrow();
    await markRunReady(t.db, run.id);
    await withTx(t.db, (tx) =>
      requestAttemptStop(tx, r.workspaceId, id, 1, {
        principalId: r.person.actor.principalId,
        realPrincipalId: r.person.actor.principalId,
      }),
    );
    await until(step, async () => (await attempts(id))[0]?.state === 'unresolved', 100);
    expect(unconfirmed).toEqual([run.id]);
    expect((await taskRow(id)).status).toBe('recovering');
    release({ code: null, signal: 'SIGKILL' });
    stdout.push(null);
    await until(step, async () => (await attempts(id))[0]?.state === 'ended', 100);
    const [one] = await attempts(id);
    expect(one).toMatchObject({ outcome: 'stopped' });
    expect(one?.stop_evidence).toMatch(/^exit:SIGKILL token_revoked_at:/);
    expect(await attempts(id)).toHaveLength(1);
  });

  it('Q-03, INV-19: the client exits but the server does not: the attempt stays unresolved with no restart until the server exits, and that late exit confirms stopped', async () => {
    let releaseServer: (e: Exit) => void = () => {};
    const serverExit = new Promise<Exit>((res) => {
      releaseServer = res;
    });
    const spawner: Spawner = (input) => {
      if (input.args[0] === 'serve') {
        const stdout = new Readable({ read() {} });
        stdout.push('server listening on http://127.0.0.1:4096\n');
        return { pid: 1, stdout, exit: serverExit, signal: () => {} };
      }
      let done: (e: Exit) => void = () => {};
      const exit = new Promise<Exit>((res) => {
        done = res;
      });
      const stdout = new Readable({ read() {} });
      void exit.then(() => stdout.push(null));
      return {
        pid: 2,
        stdout,
        exit,
        signal: (sig) => done({ code: null, signal: sig }),
      };
    };
    const unconfirmed: string[] = [];
    const step = harness({
      spawner,
      mcpConnected: () => Promise.resolve(true),
      onStopUnconfirmed: (runId) => {
        unconfirmed.push(runId);
        void withTx(t.db, (tx) => markAttemptUnresolved(tx, runId));
      },
    });
    const id = await createTask('Client exits, server stays');
    await until(step, async () => {
      const row = await t.db
        .selectFrom('run')
        .select('state')
        .where('task_id', '=', id)
        .executeTakeFirst();
      return row?.state === 'starting';
    });
    const run = await t.db
      .selectFrom('run')
      .select('id')
      .where('task_id', '=', id)
      .executeTakeFirstOrThrow();
    await markRunReady(t.db, run.id);
    await withTx(t.db, (tx) =>
      requestAttemptStop(tx, r.workspaceId, id, 1, {
        principalId: r.person.actor.principalId,
        realPrincipalId: r.person.actor.principalId,
      }),
    );
    await until(
      step,
      async () => ['unresolved', 'ended'].includes((await attempts(id))[0]?.state ?? ''),
      100,
    );
    // Well past the stop limits: still unresolved, still one attempt, the run not ended.
    for (let i = 0; i < 15; i++) {
      await step(false);
      await sleep(100);
    }
    expect((await attempts(id))[0]).toMatchObject({ state: 'unresolved' });
    expect(await attempts(id)).toHaveLength(1);
    expect((await taskRow(id)).status).toBe('recovering');
    expect(unconfirmed).toEqual([run.id]);
    releaseServer({ code: null, signal: 'SIGKILL' });
    await until(step, async () => (await attempts(id))[0]?.state === 'ended', 100);
    const [one] = await attempts(id);
    expect(one).toMatchObject({ outcome: 'stopped' });
    expect(one?.stop_evidence).toMatch(/^exit:/);
    expect(await attempts(id)).toHaveLength(1);
  });
});
