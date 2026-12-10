import { startFakeProvider, type FakeProvider } from '@koinos/testkit';
import {
  claimedRun,
  createTestDb,
  fakeModels,
  startWebApp,
  type ClaimedRun,
  type TestDb,
  type WebApp,
} from '@koinos/testkit/web-app';
import { sql } from 'kysely';
import { Writable } from 'node:stream';
import { describe, expect, it } from 'vitest';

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
  provider: FakeProvider;
  logs: string[];
}

/** A fresh database, fake provider and web app per scenario: spend rows are shared state per UTC day. */
async function withApp(
  spend: Spend,
  fn: (env: Env) => Promise<void>,
  providerOptions: Parameters<typeof startFakeProvider>[0] = {},
  onRequest?: (env: Env) => Promise<void>,
): Promise<void> {
  const t = await createTestDb();
  const logs: string[] = [];
  const ref: { env?: Env } = {};
  const provider = await startFakeProvider({
    answers: ['alpha beta gamma'],
    ...providerOptions,
    onRequest: async () => {
      if (ref.env && onRequest) await onRequest(ref.env);
    },
  });
  const web = await startWebApp(t, {
    models: fakeModels(provider),
    gateway: { pauseMaxSeconds: 0 },
    spend,
    logStream: new Writable({
      write(chunk, _enc, done) {
        logs.push(String(chunk));
        done();
      },
    }),
  });
  const env: Env = { t, web, provider, logs };
  ref.env = env;
  try {
    await fn(env);
  } finally {
    await provider.close();
    // After a client abort Node keeps an unused keep-alive socket that stalls close(); do not wait for it.
    await Promise.race([web.close(), new Promise((r) => setTimeout(r, 1500))]);
    await t.destroy();
  }
}

const chat = { model: 'turns.default', stream: true, messages: [] };
const post = (
  env: Env,
  token: string,
  body: Record<string, unknown> = chat,
  signal?: AbortSignal,
) =>
  fetch(`${env.web.url}/gateway/v1/chat/completions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
    ...(signal ? { signal } : {}),
  });

const errorOf = async (res: Response) =>
  ((await res.json()) as { error: { code: string; message: string; details?: { scope: string } } })
    .error;

const runRow = (env: Env, run: ClaimedRun) =>
  env.t.db
    .selectFrom('run')
    .select(['state', 'error', 'token_revoked_at', 'spent_microusd', 'reserved_microusd'])
    .where('id', '=', run.runId)
    .executeTakeFirstOrThrow();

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

describe('spend on /gateway/v1/chat/completions', () => {
  it('INV-28 workspace ceiling 0.01 USD: 429 spend_ceiling_reached {scope: workspace}, zero provider requests, run failed, token revoked, request queued for the next UTC day (DN-12), next call 401', async () => {
    await withApp({ ...roomy, workspaceCeilingMicrousd: 10_000 }, async (env) => {
      const run = await claimedRun(env.t.db);
      const res = await post(env, run.token);
      expect(res.status).toBe(429);
      const error = await errorOf(res);
      expect(error.code).toBe('spend_ceiling_reached');
      expect(error.details).toEqual({ scope: 'workspace' });
      expect(env.provider.requests).toHaveLength(0);
      expect(await runRow(env, run)).toMatchObject({
        state: 'failed',
        error: 'spend_ceiling_reached',
      });
      expect((await runRow(env, run)).token_revoked_at).not.toBeNull();
      const request = await env.t.db
        .selectFrom('reply_request')
        .select(['state', 'resume_at'])
        .where('id', '=', run.requestId)
        .executeTakeFirstOrThrow();
      expect(request.state).toBe('queued');
      expect(request.resume_at?.toISOString()).toMatch(/T00:05:00.000Z$/);
      expect((await post(env, run.token)).status).toBe(401);
      expect(env.provider.requests).toHaveLength(0);
    });
  });

  it('INV-28 a global ceiling refusal reports scope global', async () => {
    await withApp({ ...roomy, globalCeilingMicrousd: 10_000 }, async (env) => {
      const run = await claimedRun(env.t.db);
      const res = await post(env, run.token);
      expect(res.status).toBe(429);
      expect((await errorOf(res)).details).toEqual({ scope: 'global' });
      expect(env.provider.requests).toHaveLength(0);
    });
  });

  it('INV-28 a run-scope refusal ends the run failed(budget)', async () => {
    await withApp(roomy, async (env) => {
      const run = await claimedRun(env.t.db);
      await env.t.db
        .updateTable('run')
        .set({ budget_microusd: '1000' })
        .where('id', '=', run.runId)
        .execute();
      const res = await post(env, run.token);
      expect(res.status).toBe(429);
      expect((await errorOf(res)).details).toEqual({ scope: 'run' });
      expect(await runRow(env, run)).toMatchObject({ state: 'failed', error: 'budget' });
      expect(env.provider.requests).toHaveLength(0);
    });
  });

  it('INV-28 KOINOS_KILL_SWITCH=true: 503 kill_switch "model access off", zero provider requests, no spend_day row, run failed(kill_switch)', async () => {
    await withApp({ ...roomy, killSwitch: true }, async (env) => {
      const run = await claimedRun(env.t.db);
      const res = await post(env, run.token);
      expect(res.status).toBe(503);
      const error = await errorOf(res);
      expect(error).toMatchObject({ code: 'kill_switch', message: 'model access off' });
      expect(env.provider.requests).toHaveLength(0);
      expect(await spendRows(env)).toEqual([]);
      expect(await runRow(env, run)).toMatchObject({ state: 'failed', error: 'kill_switch' });
      expect((await post(env, run.token)).status).toBe(401);
    });
  });

  it('INV-28 the reservation is committed before the provider receives the request', async () => {
    let seen: number | null = null;
    await withApp(
      roomy,
      async (env) => {
        const run = await claimedRun(env.t.db);
        await (await post(env, run.token)).text();
        expect(seen).toBeGreaterThan(0);
      },
      {},
      async (env) => {
        const rows = await spendRows(env);
        seen = rows.find((r) => r.scope === 'global')?.reserved ?? null;
      },
    );
  });

  it('a completed stream settles from usage: reserved back to 0, spent = tokens x price, logged with tokens and cost and no body', async () => {
    await withApp(roomy, async (env) => {
      const run = await claimedRun(env.t.db);
      const body = { ...chat, messages: [{ role: 'user', content: 'PROMPT-MARKER-9' }] };
      await (await post(env, run.token, body)).text();
      // usage 10 prompt + 5 completion at the fake price 1 / 5 per Mtok = 10 + 25.
      expect(await spendRows(env)).toEqual([
        { scope: 'global', reserved: 0, spent: 35 },
        { scope: `ws:${run.fixture.workspaceId}`, reserved: 0, spent: 35 },
      ]);
      expect(await runRow(env, run)).toMatchObject({
        spent_microusd: '35',
        reserved_microusd: '0',
      });
      const line = env.logs.find((l) => l.includes('gateway settled')) ?? '';
      expect(JSON.parse(line)).toMatchObject({
        route: 'turns.default',
        provider: 'fake',
        model: 'fake-model-1',
        runId: run.runId,
        promptTokens: 10,
        completionTokens: 5,
        costMicrousd: 35,
      });
      const all = env.logs.join('');
      expect(all).not.toContain('PROMPT-MARKER-9');
      expect(all).not.toContain('alpha');
      expect(all).not.toContain(env.provider.apiKey);
    });
  });

  it('missing usage settles at the estimate', async () => {
    await withApp(
      roomy,
      async (env) => {
        const run = await claimedRun(env.t.db);
        await (await post(env, run.token)).text();
        const rows = await spendRows(env);
        // estimate = ceil(chars/4) x 1 + 4000 x 5 with an empty prompt.
        const chars = JSON.stringify({ messages: [] }).length;
        const estimate = Math.ceil(chars / 4) + 4000 * 5;
        expect(rows.find((r) => r.scope === 'global')).toEqual({
          scope: 'global',
          reserved: 0,
          spent: estimate,
        });
      },
      { omitUsage: true },
    );
  });

  it('a provider failure before the first byte settles at 0 and releases the reservation', async () => {
    await withApp(
      roomy,
      async (env) => {
        const run = await claimedRun(env.t.db);
        expect((await post(env, run.token)).status).toBe(503);
        expect(await spendRows(env)).toEqual([
          { scope: 'global', reserved: 0, spent: 0 },
          { scope: `ws:${run.fixture.workspaceId}`, reserved: 0, spent: 0 },
        ]);
      },
      { failStatus: 500 },
    );
  });

  it('a client abort mid-stream still settles', async () => {
    await withApp(
      roomy,
      async (env) => {
        const run = await claimedRun(env.t.db);
        const abort = new AbortController();
        const res = await post(env, run.token, chat, abort.signal);
        const reader = res.body?.getReader();
        await reader?.read();
        abort.abort();
        await reader?.cancel().catch(() => {});
        for (let i = 0; i < 100; i++) {
          const rows = await spendRows(env);
          if (rows.length > 0 && rows.every((r) => r.reserved === 0)) break;
          await new Promise((r) => setTimeout(r, 50));
        }
        const rows = await spendRows(env);
        expect(rows.every((r) => r.reserved === 0 && r.spent > 0)).toBe(true);
        expect((await runRow(env, run)).reserved_microusd).toBe('0');
      },
      {
        answers: ['one two three four five six seven eight nine ten'],
        chunkDelayMs: 80,
        omitUsage: true,
      },
    );
  });

  it('INV-28 20 parallel calls against a global ceiling that fits 4 never overshoot', async () => {
    const ceiling = 90_000;
    await withApp(
      { ...roomy, globalCeilingMicrousd: ceiling },
      async (env) => {
        const runs = await Promise.all(Array.from({ length: 20 }, () => claimedRun(env.t.db)));
        const results = await Promise.all(
          runs.map((r) =>
            post(env, r.token).then(async (res) => {
              await res.text();
              return res.status;
            }),
          ),
        );
        expect(results.filter((s) => s === 200)).toHaveLength(4);
        expect(results.filter((s) => s === 429)).toHaveLength(16);
        expect(env.provider.requests).toHaveLength(4);
        const g = (await spendRows(env)).find((r) => r.scope === 'global');
        expect(g).toEqual({ scope: 'global', reserved: 0, spent: 4 * 35 });
      },
      {}, // The provider holds each admitted call, so the 4 reservations stay held while the others try.
      () => new Promise((r) => setTimeout(r, 1500)),
    );
  });
});
