import { estimateSystemOneMicrousd } from '@koinos/gateway';
import { startFakeProvider, type FakeProvider } from '@koinos/testkit';
import {
  claimedRun,
  createTestDb,
  fakeModels,
  startWebApp,
  type TestDb,
  type WebApp,
} from '@koinos/testkit/web-app';
import { sql } from 'kysely';
import { Writable } from 'node:stream';
import { describe, expect, it } from 'vitest';

const SERVICE_TOKEN = 'service-token-for-systemone-tests';

interface Spend {
  workspaceCeilingMicrousd: number;
  globalCeilingMicrousd: number;
  killSwitch: boolean;
}
const roomy: Spend = {
  workspaceCeilingMicrousd: 5_000_000,
  globalCeilingMicrousd: 25_000_000,
  killSwitch: false,
};

interface Env {
  t: TestDb;
  web: WebApp;
  /** The primary route's provider (`fake`) and the fallback's (`fake2`). */
  p1: FakeProvider;
  p2: FakeProvider;
  logs: string[];
  workspaceId: string;
  models: ReturnType<typeof fakeModels>;
}

async function withApp(
  fn: (env: Env) => Promise<void>,
  options: {
    spend?: Spend;
    p1?: Parameters<typeof startFakeProvider>[0];
    p2?: Parameters<typeof startFakeProvider>[0];
  } = {},
): Promise<void> {
  const t = await createTestDb();
  const logs: string[] = [];
  const p1 = await startFakeProvider({ answers: ['alpha beta'], ...options.p1 });
  const p2 = await startFakeProvider({ apiKey: 'fake2-key', ...options.p2 });
  const models = fakeModels(p1, p2);
  const web = await startWebApp(t, {
    models,
    serviceToken: SERVICE_TOKEN,
    gateway: { pauseMaxSeconds: 0 },
    spend: options.spend ?? roomy,
    logStream: new Writable({
      write(chunk, _enc, done) {
        logs.push(String(chunk));
        done();
      },
    }),
  });
  try {
    const { fixture } = await claimedRun(t.db);
    await fn({ t, web, p1, p2, logs, workspaceId: fixture.workspaceId, models });
  } finally {
    await p1.close();
    await p2.close();
    await Promise.race([web.close(), new Promise((r) => setTimeout(r, 1500))]);
    await t.destroy();
  }
}

const QUESTIONS = [{ id: 'q1', prompt: 'SECRETPROMPT which?', options: ['optalpha', 'optbeta'] }];

const post = (env: Env, body: Record<string, unknown> = {}, token: string | null = SERVICE_TOKEN) =>
  fetch(`${env.web.url}/gateway/v1/systemone`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({
      workspace_id: env.workspaceId,
      route: 'judgments.default',
      questions: QUESTIONS,
      ...body,
    }),
  });

interface Answered {
  route: string;
  model: string;
  fallback_used: boolean;
  answers: { id: string; label: string | null; p: number | null }[];
  cost_microusd: number;
}
const errorOf = async (res: Response) =>
  ((await res.json()) as { error: { code: string; details?: { scope: string } } }).error;

const spendRows = async (env: Env) => {
  const r = await sql<{ scope: string; reserved: string; spent: string }>`
    SELECT scope, reserved_microusd AS reserved, spent_microusd AS spent FROM spend_day ORDER BY scope`.execute(
    env.t.db,
  );
  return r.rows.map((x) => ({
    scope: x.scope,
    reserved: Number(x.reserved),
    spent: Number(x.spent),
  }));
};

describe('POST /gateway/v1/systemone', () => {
  it('INV-28 no token, a wrong token, or a live run token: 401 and zero provider requests; the service token on chat completions: 401', async () => {
    await withApp(async (env) => {
      const run = await claimedRun(env.t.db);
      expect((await post(env, {}, null)).status).toBe(401);
      expect((await post(env, {}, 'wrong-token')).status).toBe(401);
      expect((await post(env, {}, run.token)).status).toBe(401);
      const chat = await fetch(`${env.web.url}/gateway/v1/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${SERVICE_TOKEN}` },
        body: JSON.stringify({ model: 'turns.default', messages: [] }),
      });
      expect(chat.status).toBe(401);
      expect(env.p1.requests).toHaveLength(0);
      expect(env.p2.requests).toHaveLength(0);
    });
  });

  it('a valid call: the primary answers, the fallback is never called, spend settles from usage', async () => {
    await withApp(async (env) => {
      const res = await post(env);
      expect(res.status).toBe(200);
      const body = (await res.json()) as Answered;
      expect(body).toMatchObject({
        route: 'judgments.default',
        model: 'fake-systemone-1',
        fallback_used: false,
        answers: [{ id: 'q1', label: 'optalpha', p: 0.97 }],
        cost_microusd: 100,
      });
      expect(env.p2.requests).toHaveLength(0);
      expect(await spendRows(env)).toEqual([
        { scope: 'global', reserved: 0, spent: 100 },
        { scope: `ws:${env.workspaceId}`, reserved: 0, spent: 100 },
      ]);
    });
  });

  it('INV-28 a reservation with no run touches spend_day only; no run row changes', async () => {
    await withApp(async (env) => {
      const before = await sql`SELECT * FROM run ORDER BY id`.execute(env.t.db);
      expect((await post(env)).status).toBe(200);
      const after = await sql`SELECT * FROM run ORDER BY id`.execute(env.t.db);
      expect(after.rows).toEqual(before.rows);
    });
  });

  it('missing usage settles at the estimate', async () => {
    await withApp(
      async (env) => {
        expect((await post(env)).status).toBe(200);
        const route = env.models.file.routes['judgments.default'];
        const estimate = estimateSystemOneMicrousd(route!, QUESTIONS);
        expect(await spendRows(env)).toEqual([
          { scope: 'global', reserved: 0, spent: estimate },
          { scope: `ws:${env.workspaceId}`, reserved: 0, spent: estimate },
        ]);
      },
      { p1: { omitUsage: true } },
    );
  });

  it('INV-28 kill switch: 503 kill_switch, zero provider requests, no spend_day row', async () => {
    await withApp(
      async (env) => {
        const res = await post(env);
        expect(res.status).toBe(503);
        expect((await errorOf(res)).code).toBe('kill_switch');
        expect(env.p1.requests).toHaveLength(0);
        expect(await spendRows(env)).toEqual([]);
      },
      { spend: { ...roomy, killSwitch: true } },
    );
  });

  it('INV-28 a workspace ceiling that cannot hold the estimate: 429 {scope: workspace}, zero provider requests', async () => {
    await withApp(
      async (env) => {
        const res = await post(env);
        expect(res.status).toBe(429);
        const error = await errorOf(res);
        expect(error.code).toBe('spend_ceiling_reached');
        expect(error.details).toEqual({ scope: 'workspace' });
        expect(env.p1.requests).toHaveLength(0);
        expect(env.p2.requests).toHaveLength(0);
      },
      { spend: { ...roomy, workspaceCeilingMicrousd: 5 } },
    );
  });

  it('INV-28 a global ceiling refusal reports scope global and leaves the workspace row unchanged', async () => {
    await withApp(
      async (env) => {
        const res = await post(env);
        expect(res.status).toBe(429);
        expect((await errorOf(res)).details).toEqual({ scope: 'global' });
        expect(env.p1.requests).toHaveLength(0);
        // The refused reservation rolled back: no row, so the workspace scope is unchanged.
        expect(await spendRows(env)).toEqual([]);
      },
      { spend: { ...roomy, globalCeilingMicrousd: 5 } },
    );
  });

  it('unknown workspace, a chat route and an unknown route: 404, no spend_day row', async () => {
    await withApp(async (env) => {
      expect(
        (await post(env, { workspace_id: '01900000-0000-7000-8000-000000000999' })).status,
      ).toBe(404);
      expect((await post(env, { route: 'turns.default' })).status).toBe(404);
      expect((await post(env, { route: 'nope' })).status).toBe(404);
      expect(await spendRows(env)).toEqual([]);
      expect(env.p1.requests).toHaveLength(0);
    });
  });

  it('a malformed body is 400 validation_failed', async () => {
    await withApp(async (env) => {
      const res = await post(env, { questions: [] });
      expect(res.status).toBe(400);
      expect((await errorOf(res)).code).toBe('validation_failed');
    });
  });

  it('INV-28 client model and provider fields never reach a provider; the fallback body carries the route pin', async () => {
    const extra = { model: 'other-model', provider: { order: ['x'] }, models: ['y'] };
    await withApp(async (env) => {
      expect((await post(env, extra)).status).toBe(200);
      expect(env.p1.requests[0]?.model).toBe('fake-systemone-1');
      expect([...(env.p1.requests[0]?.bodyKeys ?? [])].sort()).toEqual([
        'model',
        'questions',
        'state',
      ]);
    });
    await withApp(
      async (env) => {
        expect((await post(env, extra)).status).toBe(200);
        const fb = env.p2.requests[0];
        expect(fb?.model).toBe('fake-systemone-2');
        expect(fb?.providerField).toEqual({ order: ['Pinned'] });
        expect(fb?.maxTokens).toBe(512);
        expect(fb?.stream).toBeUndefined();
        expect(fb?.bodyKeys).not.toContain('models');
      },
      { p1: { failStatus: 503 } },
    );
  });

  it('a primary slower than timeout_ms: exactly one fallback request, fallback_used true; spend is the fallback price only', async () => {
    await withApp(
      async (env) => {
        const res = await post(env);
        expect(res.status).toBe(200);
        const body = (await res.json()) as Answered;
        expect(body).toMatchObject({
          route: 'judgments.fallback',
          model: 'fake-systemone-2',
          fallback_used: true,
          answers: [{ id: 'q1', label: 'optalpha', p: 0.9 }],
          cost_microusd: 400,
        });
        expect(env.p1.requests).toHaveLength(1);
        expect(env.p2.requests).toHaveLength(1);
        expect(await spendRows(env)).toEqual([
          { scope: 'global', reserved: 0, spent: 400 },
          { scope: `ws:${env.workspaceId}`, reserved: 0, spent: 400 },
        ]);
      },
      { p1: { delayMs: 2500 } },
    );
  });

  it('primary 503: one fallback; the primary settles at 0, the fallback at its price', async () => {
    await withApp(
      async (env) => {
        const body = (await (await post(env)).json()) as Answered;
        expect(body.fallback_used).toBe(true);
        expect(env.p1.requests).toHaveLength(1);
        expect(env.p2.requests).toHaveLength(1);
        expect((await spendRows(env))[0]).toEqual({ scope: 'global', reserved: 0, spent: 400 });
      },
      { p1: { failStatus: 503 } },
    );
  });

  it('primary and fallback both 503: 503 provider_unavailable, each provider got exactly one request', async () => {
    await withApp(
      async (env) => {
        const res = await post(env);
        expect(res.status).toBe(503);
        expect((await errorOf(res)).code).toBe('provider_unavailable');
        expect(env.p1.requests).toHaveLength(1);
        expect(env.p2.requests).toHaveLength(1);
        expect((await spendRows(env))[0]).toEqual({ scope: 'global', reserved: 0, spent: 0 });
      },
      { p1: { failStatus: 503 }, p2: { failStatus: 503 } },
    );
  });

  it('a non-retriable 4xx tries the fallback once and does not count toward the breaker', async () => {
    await withApp(
      async (env) => {
        for (let i = 0; i < 7; i += 1) {
          const body = (await (await post(env)).json()) as Answered;
          expect(body.fallback_used).toBe(true);
        }
        // Every call still reached the primary: the breaker stayed closed.
        expect(env.p1.requests).toHaveLength(7);
        expect(env.p2.requests).toHaveLength(7);
      },
      { p1: { failStatus: 422 } },
    );
  });

  it('breaker: five primary failures open it; the sixth call goes straight to the fallback with zero primary requests', async () => {
    await withApp(
      async (env) => {
        for (let i = 0; i < 6; i += 1) {
          const res = await post(env);
          expect(res.status).toBe(200);
          expect(((await res.json()) as Answered).fallback_used).toBe(true);
        }
        expect(env.p1.requests).toHaveLength(5);
        expect(env.p2.requests).toHaveLength(6);
      },
      { p1: { failStatus: 503 } },
    );
  });

  it('the breaker is shared: five System One failures on a provider pause chat on that provider', async () => {
    await withApp(
      async (env) => {
        for (let i = 0; i < 5; i += 1) expect((await post(env)).status).toBe(200);
        expect(env.p1.requests).toHaveLength(5);
        const run = await claimedRun(env.t.db);
        const chat = await fetch(`${env.web.url}/gateway/v1/chat/completions`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: `Bearer ${run.token}` },
          body: JSON.stringify({ model: 'turns.default', stream: true, messages: [] }),
        });
        expect(chat.status).toBe(503);
        expect(env.p1.requests).toHaveLength(5);
      },
      { p1: { failStatus: 503 } },
    );
  });

  it('malformed provider JSON gives null answers, never invented ones', async () => {
    await withApp(
      async (env) => {
        const body = (await (await post(env)).json()) as Answered;
        expect(body.fallback_used).toBe(true);
        expect(body.answers).toEqual([{ id: 'q1', label: null, p: null }]);
      },
      { p1: { failStatus: 503 }, p2: { jsonContent: () => 'not json at all' } },
    );
  });

  it('logs carry route, provider, model, tokens, cost, workspace and fallbackUsed, never a prompt, option, label or token', async () => {
    await withApp(async (env) => {
      expect((await post(env)).status).toBe(200);
      const text = env.logs.join('');
      expect(text).toContain('gateway systemone');
      const line = env.logs
        .map((l) => JSON.parse(l) as Record<string, unknown>)
        .find((e) => e.msg === 'gateway systemone');
      expect(line).toMatchObject({
        route: 'judgments.default',
        provider: 'fake',
        model: 'fake-systemone-1',
        promptTokens: 100,
        costMicrousd: 100,
        workspaceId: env.workspaceId,
        fallbackUsed: false,
        questions: 1,
      });
      for (const secret of ['SECRETPROMPT', 'optalpha', 'optbeta', SERVICE_TOKEN]) {
        expect(text).not.toContain(secret);
      }
    });
  });
});
