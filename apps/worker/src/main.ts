import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { markAttemptUnresolved, setRunBudgetMicrousd } from '@koinos/core';
import { createDb, enqueue, withTx } from '@koinos/db';
import { loadEnv } from './env.js';
import { createSystemOneClient } from './judgments/systemone-client.js';
import { buildHandlers } from './handlers/index.js';
import { STOP_RETRY_MS } from './handlers/run-watchdog.js';
import { runLoop } from './loop.js';
import { startupLog } from './log.js';
import { sweepStaleRuns } from './startup-sweep.js';
import { loadRouteTable } from './supervisor/route-limits.js';
import { Slots } from './supervisor/slots.js';
import { canIsolate, RunSupervisor } from './supervisor/supervisor.js';

const env = loadEnv();
setRunBudgetMicrousd(env.KOINOS_RUN_BUDGET_USD);
const handle = createDb(env.DATABASE_URL);
const { db } = handle;
const controller = new AbortController();

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    controller.abort();
  });
}

const routes = loadRouteTable(env.KOINOS_MODELS_CONFIG);
const slots = new Slots(env.KOINOS_WORKER_CONCURRENCY);
// 08 §3: runs live on tmpfs in the container; outside it (dev, CI) a temp directory stands in.
const runsRoot = canIsolate() ? '/var/lib/koinos/runs' : join(tmpdir(), 'koinos-runs');
const supervisor = new RunSupervisor({
  command: [env.OPENCODE_BIN],
  mcpUrl: `${env.KOINOS_INTERNAL_URL}/mcp`,
  gatewayUrl: `${env.KOINOS_INTERNAL_URL}/gateway/v1`,
  runsRoot,
  slots,
  limits: (route) => routes.limits(route),
  wallClockMs: env.KOINOS_RUN_WALL_CLOCK_SECONDS * 1000,
  status: async (runId) => {
    const row = await db
      .selectFrom('run')
      .select(['state', 'token_revoked_at'])
      .where('id', '=', runId)
      .executeTakeFirst();
    return row ? { state: row.state, tokenRevoked: row.token_revoked_at !== null } : null;
  },
  log: startupLog,
  // 08 §3 Stop path: no exit within the limit leaves the attempt `unresolved`; the watchdog retries.
  onStopUnconfirmed: (runId) => {
    void withTx(db, (tx) => markAttemptUnresolved(tx, runId))
      .then(() =>
        enqueue(db, {
          lane: 'worker',
          kind: 'run.watchdog',
          payload: { runId, n: 1000 },
          dedupeKey: `run.watchdog:${runId}:1000`,
          runAt: new Date(Date.now() + STOP_RETRY_MS),
        }),
      )
      .catch(() => startupLog('stop confirmation failed', { runId }));
  },
});

console.log('worker started');
const swept = await sweepStaleRuns(db);
if (swept > 0) startupLog('stale runs ended', { count: swept });

const inflight = new Set<Promise<void>>();
await runLoop({
  db,
  signal: controller.signal,
  concurrency: env.KOINOS_WORKER_CONCURRENCY,
  handlers: buildHandlers({
    systemOne: createSystemOneClient({
      baseUrl: env.KOINOS_INTERNAL_URL,
      token: env.KOINOS_SERVICE_TOKEN,
    }),
    supervisor,
    slots,
    wallClockSeconds: env.KOINOS_RUN_WALL_CLOCK_SECONDS,
    contextTokens: (route) => routes.contextTokens(route),
    routeOf: async (d, runId) => {
      const row = await d
        .selectFrom('run as r')
        .innerJoin('agent_definition as a', 'a.id', 'r.agent_definition_id')
        .select('a.model_route')
        .where('r.id', '=', runId)
        .executeTakeFirstOrThrow();
      return row.model_route;
    },
    stop: (runId) => supervisor.stop(runId, 'wall_clock'),
    inflight,
    log: startupLog,
  }),
  onError: (message) => {
    console.error(`worker iteration failed: ${message}`);
  },
});
await Promise.allSettled([...inflight]);
await handle.destroy();
console.log('worker stopped');
