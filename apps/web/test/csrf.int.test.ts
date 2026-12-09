import { memberWithHome } from '@koinos/testkit';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { api, commandKey, sessionFor, startApp, type TestApp, errorCode } from './helpers.js';

let s: TestApp;
let room: string;
let session: string;

beforeAll(async () => {
  s = await startApp();
  const me = await memberWithHome(s.t.db);
  room = me.homeRoomId;
  session = await sessionFor(s.t, me);
});
afterAll(async () => {
  await s.close();
});

const post = (extra: Parameters<typeof api>[3]) =>
  api(s.app, 'POST', `/rooms/${room}/messages`, {
    body: { commandKey: commandKey(), body: 'hi' },
    ...extra,
  });

describe('CSRF', () => {
  it('a mutating request without the header gives 403 csrf_failed', async () => {
    const res = await post({ session, noCsrf: true, headers: { origin: 'http://localhost:5173' } });
    expect(res.status).toBe(403);
    expect(errorCode(res)).toBe('csrf_failed');
  });

  it('a mutating request with another Origin gives 403 csrf_failed', async () => {
    const res = await post({ session, origin: 'https://evil.example' });
    expect(res.status).toBe(403);
    expect(errorCode(res)).toBe('csrf_failed');
  });

  it('a mutating request without an Origin gives 403 csrf_failed', async () => {
    const res = await post({ session, noCsrf: true, headers: { 'x-koinos-csrf': '1' } });
    expect(res.status).toBe(403);
  });

  it('GET is unaffected', async () => {
    const res = await api(s.app, 'GET', `/rooms/${room}`, {
      session,
      origin: 'https://evil.example',
    });
    expect(res.status).toBe(200);
  });

  it('no cookie gives 401 before CSRF', async () => {
    const res = await post({ noCsrf: true });
    expect(res.status).toBe(401);
    expect(errorCode(res)).toBe('unauthenticated');
  });

  it('the correct header and Origin pass', async () => {
    expect((await post({ session })).status).toBe(201);
  });
});
