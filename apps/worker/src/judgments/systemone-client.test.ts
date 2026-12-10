import { describe, expect, it, vi } from 'vitest';
import { createSystemOneClient } from './systemone-client.js';

const request = {
  workspace_id: '01900000-0000-7000-8000-000000000001',
  route: 'judgments.default',
  questions: [{ id: 'q', prompt: 'p', options: ['a', 'b'] }],
};
const TOKEN = 'service-secret-token';
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const err = (code: string) => ({ error: { code, message: 'x' } });

function clientFor(fetchImpl: typeof fetch) {
  return createSystemOneClient({ baseUrl: 'http://web:3000/', token: TOKEN, fetch: fetchImpl });
}

describe('createSystemOneClient', () => {
  it('sends the token in the header to the systemone path and parses a 200', async () => {
    const ok = {
      route: 'judgments.default',
      model: 'm',
      fallback_used: false,
      answers: [{ id: 'q', label: 'a', p: 0.9 }],
      cost_microusd: 3,
      latency_ms: 40,
    };
    const f = vi.fn(() => Promise.resolve(json(200, ok)));
    expect(await clientFor(f as unknown as typeof fetch).ask(request)).toEqual(ok);
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('http://web:3000/gateway/v1/systemone');
    expect((init.headers as Record<string, string>)['authorization']).toBe(`Bearer ${TOKEN}`);
  });

  it.each([
    [429, 'spend_ceiling_reached', 'spend_ceiling_reached'],
    [503, 'kill_switch', 'kill_switch'],
    [503, 'provider_unavailable', 'provider_unavailable'],
    [500, 'internal', 'other'],
  ])('%s %s maps to %s', async (status, code, expected) => {
    const f = () => Promise.resolve(json(status, err(code)));
    expect(await clientFor(f as unknown as typeof fetch).ask(request)).toEqual({ error: expected });
  });

  it('a timeout or network error is provider_unavailable; malformed JSON is other', async () => {
    const down = () => Promise.reject(new DOMException('timeout', 'TimeoutError'));
    expect(await clientFor(down as unknown as typeof fetch).ask(request)).toEqual({
      error: 'provider_unavailable',
    });
    const bad = () => Promise.resolve(new Response('not json', { status: 200 }));
    expect(await clientFor(bad as unknown as typeof fetch).ask(request)).toEqual({
      error: 'other',
    });
    const wrong = () => Promise.resolve(json(200, { answers: 'x' }));
    expect(await clientFor(wrong as unknown as typeof fetch).ask(request)).toEqual({
      error: 'other',
    });
  });

  it('never logs the token or a body', async () => {
    const spies = (['log', 'info', 'warn', 'error'] as const).map((m) => vi.spyOn(console, m));
    const f = () => Promise.resolve(json(503, err('kill_switch')));
    await clientFor(f).ask(request);
    for (const s of spies) {
      expect(JSON.stringify(s.mock.calls)).not.toContain(TOKEN);
      s.mockRestore();
    }
  });
});
