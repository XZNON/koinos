import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createTaskCommand } from '@koinos/core';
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
import { Slots } from '../src/supervisor/slots.js';
import { processSpawner, type Spawner } from '../src/supervisor/spawner.js';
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
  tmp = mkdtempSync(join(tmpdir(), 'koinos-ended-attempt-'));
  r = await taskRoom(t.db);
});
afterAll(async () => {
  await web.close();
  await provider.close();
  await t.destroy();
  rmSync(tmp, { recursive: true, force: true });
});

const key = (): string => `01900000-0000-7000-8000-${crypto.randomUUID().slice(-12)}`;

function harness(opts: { spawner?: Spawner; onStopUnconfirmed?: (runId: string) => void } = {}) {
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

const runOf = (taskId: string) =>
  t.db.selectFrom('run').selectAll().where('task_id', '=', taskId).executeTakeFirstOrThrow();

/** Ends the attempt and revokes its token without ending the run (the supervisor's poll finds both). */
async function endAttemptBehindTheRun(taskId: string, outcome: 'stopped' | 'failed') {
  await t.db
    .updateTable('attempt')
    .set({ state: 'ended', outcome, ended_at: new Date() })
    .where('task_id', '=', taskId)
    .where('attempt_no', '=', 1)
    .execute();
  await t.db
    .updateTable('run')
    .set({ token_revoked_at: new Date() })
    .where('task_id', '=', taskId)
    .execute();
}

describe('INV-30: a revoked token on an already-ended attempt still ends the run', () => {
  it.each([
    ['stopped', 'stopped', null],
    ['failed', 'failed', 'nonzero_exit'],
  ] as const)(
    'attempt ended(%s): run %s, process stopped, token revoked',
    async (outcome, state, error) => {
      const id = await createTask(`Ended ${outcome} [fake:hang]`);
      let proc: ReturnType<Spawner> | undefined;
      const step = harness({
        spawner: (input) => (proc = processSpawner(input)),
      });
      await until(step, async () => (await attempts(id))[0]?.state === 'running', 60);
      await endAttemptBehindTheRun(id, outcome);
      await until(step, async () => !['starting', 'running'].includes((await runOf(id)).state), 60);
      const run = await runOf(id);
      expect(run).toMatchObject({ state, error });
      expect(run.token_revoked_at).not.toBeNull();
      expect(run.ended_at).not.toBeNull();
      await proc?.exit;
      expect(await attempts(id)).toHaveLength(1);
      expect((await attempts(id))[0]).toMatchObject({ state: 'ended', outcome });
    },
  );
});
