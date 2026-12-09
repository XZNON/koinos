import { ErrorEnvelope } from '@koinos/contracts';
import { roomWithMaster } from '@koinos/testkit';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  api,
  commandKey,
  sessionFor,
  startApp,
  type TestApp,
  errorCode,
  posted,
} from './helpers.js';

let s: TestApp;
let room: string;
let session: string;

beforeAll(async () => {
  s = await startApp();
  const fixture = await roomWithMaster(s.t.db);
  room = fixture.roomId;
  session = await sessionFor(s.t, fixture.person);
});
afterAll(async () => {
  await s.close();
});

describe('POST /rooms/:id/messages idempotency', () => {
  it('INV-24 replaying with the same commandKey returns the same message and status with one event', async () => {
    const body = { commandKey: commandKey(), body: 'once' };
    const first = await api(s.app, 'POST', `/rooms/${room}/messages`, { session, body });
    const second = await api(s.app, 'POST', `/rooms/${room}/messages`, { session, body });
    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    expect(second.body).toEqual(first.body);
    expect(posted(first).replyRequests).toEqual([]);
    const events = await s.t.db
      .selectFrom('event')
      .select('seq')
      .where('room_id', '=', room)
      .where('subject_id', '=', posted(first).message.id)
      .execute();
    expect(events).toHaveLength(1);
  });

  it('the same key with another body gives 409 idempotency_mismatch', async () => {
    const key = commandKey();
    await api(s.app, 'POST', `/rooms/${room}/messages`, {
      session,
      body: { commandKey: key, body: 'a' },
    });
    const res = await api(s.app, 'POST', `/rooms/${room}/messages`, {
      session,
      body: { commandKey: key, body: 'b' },
    });
    expect(res.status).toBe(409);
    expect(errorCode(res)).toBe('idempotency_mismatch');
  });

  it('a missing commandKey gives 400 validation_failed', async () => {
    const res = await api(s.app, 'POST', `/rooms/${room}/messages`, {
      session,
      body: { body: 'x' },
    });
    expect(res.status).toBe(400);
    expect(errorCode(res)).toBe('validation_failed');
  });

  it('an empty body, 4 addressed IDs and a bad room ID give 400', async () => {
    const empty = await api(s.app, 'POST', `/rooms/${room}/messages`, {
      session,
      body: { commandKey: commandKey(), body: '   ' },
    });
    expect(empty.status).toBe(400);
    const ids = Array.from({ length: 4 }, (_, i) => `0190aaaa-0000-7000-8000-00000000000${i}`);
    const many = await api(s.app, 'POST', `/rooms/${room}/messages`, {
      session,
      body: { commandKey: commandKey(), body: 'x', addressedIds: ids },
    });
    expect(many.status).toBe(400);
    const badRoom = await api(s.app, 'GET', '/rooms/not-a-uuid', { session });
    expect(badRoom.status).toBe(400);
  });

  it('a malformed JSON body gives 400 validation_failed', async () => {
    const res = await s.app.inject({
      method: 'POST',
      url: `/api/v1/rooms/${room}/messages`,
      headers: {
        cookie: `koinos_session=${session}`,
        'content-type': 'application/json',
        'x-koinos-csrf': '1',
        origin: 'http://localhost:5173',
      },
      payload: '{nope',
    });
    expect(res.statusCode).toBe(400);
    expect(ErrorEnvelope.parse(JSON.parse(res.body)).error.code).toBe('validation_failed');
  });
});
