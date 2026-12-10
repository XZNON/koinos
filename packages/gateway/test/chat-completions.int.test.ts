import {
  createTestDb,
  claimedRun,
  fakeModels,
  startWebApp,
  type TestDb,
  type WebApp,
} from '@koinos/testkit/web-app';
import { startFakeProvider, type FakeProvider } from '@koinos/testkit';
import { Writable } from 'node:stream';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

let t: TestDb;
let web: WebApp;
let provider: FakeProvider;
const logs: string[] = [];
beforeAll(async () => {
  t = await createTestDb();
  provider = await startFakeProvider({ answers: ['alpha beta gamma'] });
  web = await startWebApp(t, {
    models: fakeModels(provider),
    logStream: new Writable({
      write(chunk, _enc, done) {
        logs.push(String(chunk));
        done();
      },
    }),
  });
});
afterAll(async () => {
  await web.close();
  await provider.close();
  await t.destroy();
});

const post = (token: string, body: Record<string, unknown>) =>
  fetch(`${web.url}/gateway/v1/chat/completions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  });

const chat = { model: 'turns.default', stream: true, temperature: 0.5, messages: [] };

describe('POST /gateway/v1/chat/completions', () => {
  it('passes SSE chunks through in order, with the provider model, usage forced and temperature dropped', async () => {
    const run = await claimedRun(t.db);
    const before = provider.requests.length;
    const res = await post(run.token, chat);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/event-stream');
    const text = await res.text();
    const words = [...text.matchAll(/"content":"([^"]*)"/g)].map((m) => m[1]);
    expect(words.join('')).toBe('alpha beta gamma');
    expect(text.trimEnd().endsWith('data: [DONE]')).toBe(true);
    expect(provider.requests).toHaveLength(before + 1);
    expect(provider.requests.at(-1)).toMatchObject({
      authorized: true,
      model: 'fake-model-1',
      streamOptions: { include_usage: true },
      hasTemperature: false,
    });
  });

  it('the captured logs contain no prompt, completion or key', async () => {
    const run = await claimedRun(t.db);
    const body = { ...chat, messages: [{ role: 'user', content: 'PROMPT-MARKER-123' }] };
    await (await post(run.token, body)).text();
    const all = logs.join('');
    expect(all).toContain('gateway call');
    expect(all).not.toContain('PROMPT-MARKER-123');
    expect(all).not.toContain('alpha');
    expect(all).not.toContain(provider.apiKey);
    expect(all).not.toContain(run.token);
  });

  it('INV-30 a completed run token → 401 and zero provider requests', async () => {
    const run = await claimedRun(t.db);
    await t.db
      .updateTable('run')
      .set({ state: 'completed', token_revoked_at: new Date(), ended_at: new Date() })
      .where('id', '=', run.runId)
      .execute();
    const before = provider.requests.length;
    expect((await post(run.token, chat)).status).toBe(401);
    expect((await post('kr_unknown', chat)).status).toBe(401);
    expect(provider.requests).toHaveLength(before);
  });

  it("INV-28 a model other than the run's route → forbidden and zero provider requests", async () => {
    const run = await claimedRun(t.db);
    const before = provider.requests.length;
    const res = await post(run.token, { ...chat, model: 'fake-model-1' });
    expect(res.status).toBe(403);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe('forbidden');
    expect(provider.requests).toHaveLength(before);
  });

  it('a provider failure before the first byte → 503 provider_unavailable', async () => {
    const failing = await startFakeProvider({ failStatus: 500 });
    const app = await startWebApp(t, {
      models: fakeModels(failing),
      gateway: { pauseMaxSeconds: 0 },
    });
    try {
      const run = await claimedRun(t.db);
      const res = await fetch(`${app.url}/gateway/v1/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${run.token}` },
        body: JSON.stringify(chat),
      });
      expect(res.status).toBe(503);
      expect(((await res.json()) as { error: { code: string } }).error.code).toBe(
        'provider_unavailable',
      );
    } finally {
      await app.close();
      await failing.close();
    }
  });
});
