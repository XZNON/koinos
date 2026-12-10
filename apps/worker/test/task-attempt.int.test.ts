import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { postMessageCommand } from '@koinos/core';
import {
  FAKE_OPENCODE_PATH,
  startFakeProvider,
  taskRoom,
  type FakeProvider,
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
import { processSpawner } from '../src/supervisor/spawner.js';
import { RunSupervisor } from '../src/supervisor/supervisor.js';

let t: TestDb;
let web: WebApp;
let provider: FakeProvider;
let tmp: string;
beforeAll(async () => {
  t = await createTestDb();
  provider = await startFakeProvider({ answers: ['Handing this to QA.'] });
  web = await startWebApp(t, { models: fakeModels(provider) });
  tmp = mkdtempSync(join(tmpdir(), 'koinos-task-'));
});
afterAll(async () => {
  await web.close();
  await provider.close();
  await t.destroy();
  rmSync(tmp, { recursive: true, force: true });
});

const key = (): string => `01900000-0000-7000-8000-${crypto.randomUUID().slice(-12)}`;

function harness() {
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
    spawner: processSpawner,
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
  return async () => {
    await runOnce({ db: t.db, concurrency: 4, handlers, heartbeatPath: join(tmp, 'heartbeat') });
    await Promise.all([...inflight]);
  };
}

describe('DoD 2: the room master delegates to QA and the finding shows in the requesting room', () => {
  it('delegate → accept → attempt run (task frame) → report → done, task.reported in the room feed', async () => {
    const r = await taskRoom(t.db);
    const child = {
      title: `Verify checkout [fake:report={"summary":"The postcode field is dropped","outcome":"fail"}]`,
      brief: 'Check the checkout form',
      expected_result: 'A finding',
      kind: 'verify',
      assignee_id: r.qaAgentId,
    };
    await postMessageCommand(t.db, r.person.actor, r.roomId, {
      commandKey: key(),
      body: `please verify the form [fake:delegate=${JSON.stringify(child)}]`,
      addressedIds: [r.masterAgentId],
    });
    const step = harness();
    let task;
    for (let i = 0; i < 100 && task?.status !== 'done'; i++) {
      await step();
      task = await t.db
        .selectFrom('task')
        .selectAll()
        .where('created_by', '=', r.masterAgentId)
        .executeTakeFirst();
      if (task?.status !== 'done') await new Promise((res) => setTimeout(res, 100));
    }
    expect(task).toMatchObject({
      status: 'done',
      outcome: 'fail',
      assignee_principal_id: r.qaAgentId,
      owner_principal_id: r.person.principalId,
      current_attempt_no: 1,
      depth: 0,
    });
    const attempt = await t.db
      .selectFrom('attempt')
      .select(['state', 'outcome'])
      .where('task_id', '=', task?.id ?? '')
      .executeTakeFirstOrThrow();
    expect(attempt).toEqual({ state: 'ended', outcome: 'completed' });
    const reported = await t.db
      .selectFrom('event')
      .select(['room_id', 'actor_principal_id', 'payload'])
      .where('subject_id', '=', task?.id ?? '')
      .where('kind', '=', 'task.reported')
      .executeTakeFirstOrThrow();
    expect(reported).toMatchObject({ room_id: r.roomId, actor_principal_id: r.qaAgentId });
    expect(reported.payload).toMatchObject({ summary: 'The postcode field is dropped' });
    // The QA run ended completed and holds no live token.
    const qaRun = await t.db
      .selectFrom('run')
      .select(['state', 'token_revoked_at', 'audience_room_id'])
      .where('task_id', '=', task?.id ?? '')
      .executeTakeFirstOrThrow();
    expect(qaRun.audience_room_id).toBe(r.roomId);
    expect(qaRun.token_revoked_at).not.toBeNull();
  });
});
