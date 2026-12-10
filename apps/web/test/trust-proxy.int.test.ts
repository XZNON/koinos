import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, type TestApp } from './helpers.js';

// 12 section 2: KOINOS_TRUST_PROXY_HOPS. Behind Caddy (and cloudflared) the socket peer is a proxy,
// so the per-IP limit must key on the client address the trusted proxies appended, never on a
// header the client wrote.

let hops0: TestApp;
let hops1: TestApp;

beforeAll(async () => {
  hops0 = await startApp({ rateLimits: { authPerMinute: 2, principalPerMinute: 300 } });
  hops1 = await startApp(
    { rateLimits: { authPerMinute: 2, principalPerMinute: 300 }, trustProxyHops: 1 },
    hops0.t,
  );
});
afterAll(async () => {
  await hops1.close();
  await hops0.close();
});

let n = 0;
/** One sign-in attempt from `peer` with a distinct email, so only the IP key can limit it. */
const attempt = async (app: TestApp['app'], peer: string, xff?: string): Promise<number> =>
  (
    await app.inject({
      method: 'POST',
      url: '/api/v1/auth/sign-in',
      remoteAddress: peer,
      headers: {
        'x-koinos-csrf': '1',
        origin: 'http://localhost:5173',
        ...(xff ? { 'x-forwarded-for': xff } : {}),
      },
      payload: { email: `u${++n}@example.test`, password: 'wrong-password' },
    })
  ).statusCode;

describe('KOINOS_TRUST_PROXY_HOPS (INV rate limits behind a proxy)', () => {
  it('with 0 hops the header is ignored: rotating it does not escape the per-IP limit', async () => {
    const codes = [];
    for (let i = 0; i < 4; i++) codes.push(await attempt(hops0.app, '10.1.0.1', `6.6.6.${i}`));
    expect(codes).toEqual([401, 401, 429, 429]);
  });

  it('with 1 hop a spoofed leading X-Forwarded-For entry does not change the key', async () => {
    // The proxy at 172.18.0.2 appended the real client 203.0.113.9; the client wrote the first entry.
    const codes = [];
    for (let i = 0; i < 4; i++) {
      codes.push(await attempt(hops1.app, '172.18.0.2', `6.6.6.${i}, 203.0.113.9`));
    }
    expect(codes).toEqual([401, 401, 429, 429]);
  });

  it('with 1 hop two real clients behind the same proxy have separate limits', async () => {
    for (let i = 0; i < 3; i++) await attempt(hops1.app, '172.18.0.3', '198.51.100.1');
    expect(await attempt(hops1.app, '172.18.0.3', '198.51.100.1')).toBe(429);
    expect(await attempt(hops1.app, '172.18.0.3', '198.51.100.2')).toBe(401);
  });
});
