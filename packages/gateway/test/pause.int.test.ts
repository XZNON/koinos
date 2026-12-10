import { startFakeProvider } from '@koinos/testkit';
import { claimedRun, createTestDb, fakeModels, startWebApp } from '@koinos/testkit/web-app';
import { describe, expect, it } from 'vitest';

const chat = { model: 'turns.default', stream: true, messages: [] };

async function scenario(
  providerOptions: Parameters<typeof startFakeProvider>[0],
  pause: { pauseMaxSeconds?: number },
  fn: (env: {
    t: Awaited<ReturnType<typeof createTestDb>>;
    url: string;
    provider: Awaited<ReturnType<typeof startFakeProvider>>;
    web: Awaited<ReturnType<typeof startWebApp>>;
  }) => Promise<void>,
) {
  const t = await createTestDb();
  const provider = await startFakeProvider(providerOptions);
  const web = await startWebApp(t, {
    models: fakeModels(provider),
    gateway: { ...pause, sleep: (ms) => new Promise((r) => setTimeout(r, Math.min(ms, 50))) },
  });
  try {
    await fn({ t, url: web.url, provider, web });
  } finally {
    await provider.close();
    await Promise.race([web.close(), new Promise((r) => setTimeout(r, 1500))]);
    await t.destroy();
  }
}

const post = (url: string, token: string, signal?: AbortSignal) =>
  fetch(`${url}/gateway/v1/chat/completions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify(chat),
    ...(signal ? { signal } : {}),
  });

describe('provider pause on /gateway/v1/chat/completions', () => {
  it('INV-20 provider 503 pauses the run with run.paused_provider, the retry succeeds, run.running follows, one reservation settles once, the stream reaches the client', async () => {
    await scenario({ failStatuses: [503, 503], answers: ['alpha beta'] }, {}, async (env) => {
      const run = await claimedRun(env.t.db);
      const res = await post(env.url, run.token);
      expect(res.status).toBe(200);
      expect(await res.text()).toContain('alpha');
      expect(env.provider.requests).toHaveLength(3);
      const kinds = (
        await env.t.db
          .selectFrom('event')
          .select('kind')
          .where('subject_id', '=', run.runId)
          .orderBy('seq')
          .execute()
      ).map((e) => e.kind);
      expect(kinds.filter((k) => k.startsWith('run.'))).toEqual([
        'run.starting',
        'run.paused_provider',
        'run.running',
      ]);
      const row = await env.t.db
        .selectFrom('run')
        .select(['state', 'error', 'reserved_microusd'])
        .where('id', '=', run.runId)
        .executeTakeFirstOrThrow();
      expect(row.state).toBe('running');
      expect(row.error).toBeNull();
      expect(Number(row.reserved_microusd)).toBe(0);
    });
  });

  it('INV-20 a pause outlasting pause_max_seconds → 503 provider_unavailable, run failed(provider_unavailable), token revoked, reply request failed', async () => {
    await scenario({ failStatus: 503 }, { pauseMaxSeconds: 1 }, async (env) => {
      const run = await claimedRun(env.t.db);
      const res = await post(env.url, run.token);
      expect(res.status).toBe(503);
      const row = await env.t.db
        .selectFrom('run')
        .select(['state', 'error', 'token_revoked_at', 'reserved_microusd'])
        .where('id', '=', run.runId)
        .executeTakeFirstOrThrow();
      expect(row).toMatchObject({ state: 'failed', error: 'provider_unavailable' });
      expect(row.token_revoked_at).not.toBeNull();
      expect(Number(row.reserved_microusd)).toBe(0);
      const request = await env.t.db
        .selectFrom('reply_request')
        .select('state')
        .where('id', '=', run.requestId)
        .executeTakeFirstOrThrow();
      expect(request.state).toBe('failed');
    });
  });

  it('INV-20 a failure after the first byte ends the stream with an error and the run failed(stream_error), with no pause', async () => {
    await scenario({ breakAfterChunks: 1, answers: ['alpha beta gamma'] }, {}, async (env) => {
      const run = await claimedRun(env.t.db);
      const res = await post(env.url, run.token);
      await res.text().catch(() => undefined);
      await new Promise((r) => setTimeout(r, 1500));
      const row = await env.t.db
        .selectFrom('run')
        .select(['state', 'error'])
        .where('id', '=', run.runId)
        .executeTakeFirstOrThrow();
      expect(row).toMatchObject({ state: 'failed', error: 'stream_error' });
      const paused = await env.t.db
        .selectFrom('event')
        .select('id')
        .where('subject_id', '=', run.runId)
        .where('kind', '=', 'run.paused_provider')
        .execute();
      expect(paused).toHaveLength(0);
      expect(env.provider.requests).toHaveLength(1);
    });
  });

  it('the breaker is shared by the provider: after five failures a second run makes no provider request', async () => {
    await scenario({ failStatus: 503 }, { pauseMaxSeconds: 1 }, async (env) => {
      const first = await claimedRun(env.t.db);
      expect((await post(env.url, first.token)).status).toBe(503);
      expect(env.provider.requests).toHaveLength(5);
      const second = await claimedRun(env.t.db);
      expect((await post(env.url, second.token)).status).toBe(503);
      expect(env.provider.requests).toHaveLength(5);
      const row = await env.t.db
        .selectFrom('run')
        .select(['state', 'error'])
        .where('id', '=', second.runId)
        .executeTakeFirstOrThrow();
      expect(row).toEqual({ state: 'failed', error: 'provider_unavailable' });
    });
  });

  it('after a client abort mid-stream the server closes within 1.5 s', async () => {
    await scenario({ answers: ['a b c d e f g h'], chunkDelayMs: 300 }, {}, async (env) => {
      const run = await claimedRun(env.t.db);
      const abort = new AbortController();
      const res = await post(env.url, run.token, abort.signal);
      await res.body?.getReader().read();
      abort.abort();
      const closed = await Promise.race([
        env.web.close().then(() => 'closed'),
        new Promise((r) => setTimeout(() => r('open'), 1500)),
      ]);
      expect(closed).toBe('closed');
    });
  });

  it('INV-20 a client abort during a pause fails the run (provider_unavailable), never leaves it paused', async () => {
    await scenario({ failStatus: 503 }, {}, async (env) => {
      const run = await claimedRun(env.t.db);
      const abort = new AbortController();
      const sent = post(env.url, run.token, abort.signal).catch(() => undefined);
      await expect
        .poll(
          async () =>
            (
              await env.t.db
                .selectFrom('run')
                .select('state')
                .where('id', '=', run.runId)
                .executeTakeFirstOrThrow()
            ).state,
          { timeout: 5000, interval: 50 },
        )
        .toBe('paused_provider');
      abort.abort();
      await sent;
      await expect
        .poll(
          async () =>
            await env.t.db
              .selectFrom('run')
              .select(['state', 'error'])
              .where('id', '=', run.runId)
              .executeTakeFirstOrThrow(),
          { timeout: 5000, interval: 50 },
        )
        .toEqual({ state: 'failed', error: 'provider_unavailable' });
      const after = await env.t.db
        .selectFrom('run')
        .select(['token_revoked_at', 'reserved_microusd'])
        .where('id', '=', run.runId)
        .executeTakeFirstOrThrow();
      expect(after.token_revoked_at).not.toBeNull();
      expect(Number(after.reserved_microusd)).toBe(0);
    });
  });
});
