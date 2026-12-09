import { roomWithMaster } from '@koinos/testkit';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  api,
  commandKey,
  sessionFor,
  startApp,
  type TestApp,
  errorCode,
  events,
  messages,
} from './helpers.js';

let s: TestApp;
let room: string;
let session: string;

beforeAll(async () => {
  s = await startApp();
  // A shared room: an unaddressed message there activates nobody, so the feed holds messages only.
  const fixture = await roomWithMaster(s.t.db);
  room = fixture.roomId;
  session = await sessionFor(s.t, fixture.person);
  for (const text of ['one', 'two', 'three']) {
    await api(s.app, 'POST', `/rooms/${room}/messages`, {
      session,
      body: { commandKey: commandKey(), body: text },
    });
  }
});
afterAll(async () => {
  await s.close();
});

describe('GET /rooms/:id/events', () => {
  it('after returns seq > after in order with lastSeq and hasMore', async () => {
    const all = await api(s.app, 'GET', `/rooms/${room}/events`, { session });
    expect(all.status).toBe(200);
    expect(events(all).items.map((e) => e.seq)).toEqual([1, 2, 3]);
    expect(all.body).toMatchObject({ lastSeq: 3, hasMore: false });
    expect(events(all).items[0]).toMatchObject({ kind: 'message.created', subjectKind: 'message' });

    const page = await api(s.app, 'GET', `/rooms/${room}/events?after=1&limit=1`, { session });
    expect(events(page).items.map((e) => e.seq)).toEqual([2]);
    expect(page.body).toMatchObject({ lastSeq: 3, hasMore: true });

    const none = await api(s.app, 'GET', `/rooms/${room}/events?after=3`, { session });
    expect(none.body).toMatchObject({ items: [], lastSeq: 3, hasMore: false });
  });

  it('limit above 500 gives 400', async () => {
    const res = await api(s.app, 'GET', `/rooms/${room}/events?limit=501`, { session });
    expect(res.status).toBe(400);
    expect(errorCode(res)).toBe('validation_failed');
  });

  it('GET /rooms/:id/messages pages history and wraps items', async () => {
    const res = await api(s.app, 'GET', `/rooms/${room}/messages?before=3`, { session });
    expect(res.status).toBe(200);
    expect(messages(res).items.map((m) => m.body)).toEqual(['one', 'two']);
  });
});
