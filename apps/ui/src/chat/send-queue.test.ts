import { describe, expect, it } from 'vitest';
import { ApiError } from '../api/client.js';
import {
  describeSendError,
  emptyQueue,
  keyForSend,
  nextToSend,
  queueReducer,
  type QueuedMessage,
} from './send-queue.js';

const msg = (key: string, body = key): QueuedMessage => ({
  commandKey: key,
  body,
  addressedIds: [],
});

describe('send queue', () => {
  it('starts empty and idle', () => {
    expect(nextToSend(emptyQueue)).toBeNull();
  });

  it('sends the first message, then the next, in the order sent', () => {
    let s = queueReducer(emptyQueue, { type: 'enqueue', message: msg('a') });
    s = queueReducer(s, { type: 'enqueue', message: msg('b') });
    expect(nextToSend(s)?.commandKey).toBe('a');
    s = queueReducer(s, { type: 'started', commandKey: 'a' });
    expect(nextToSend(s)).toBeNull();
    s = queueReducer(s, { type: 'succeeded', commandKey: 'a' });
    expect(nextToSend(s)?.commandKey).toBe('b');
    s = queueReducer(s, { type: 'started', commandKey: 'b' });
    s = queueReducer(s, { type: 'succeeded', commandKey: 'b' });
    expect(s.messages).toEqual([]);
  });

  it('keeps messages queued while one is sending', () => {
    let s = queueReducer(emptyQueue, { type: 'enqueue', message: msg('a') });
    s = queueReducer(s, { type: 'started', commandKey: 'a' });
    s = queueReducer(s, { type: 'enqueue', message: msg('b') });
    expect(s.messages.map((m) => m.commandKey)).toEqual(['a', 'b']);
    expect(s.phase).toBe('sending');
  });

  it('stops the queue on failure and keeps every text', () => {
    let s = queueReducer(emptyQueue, { type: 'enqueue', message: msg('a') });
    s = queueReducer(s, { type: 'enqueue', message: msg('b') });
    s = queueReducer(s, { type: 'started', commandKey: 'a' });
    s = queueReducer(s, { type: 'failed', commandKey: 'a', error: 'offline' });
    expect(s.phase).toBe('failed');
    expect(s.error).toBe('offline');
    expect(nextToSend(s)).toBeNull();
    expect(s.messages.map((m) => m.body)).toEqual(['a', 'b']);
  });

  it('retry sends the same message with the same key', () => {
    let s = queueReducer(emptyQueue, { type: 'enqueue', message: msg('a') });
    s = queueReducer(s, { type: 'started', commandKey: 'a' });
    s = queueReducer(s, { type: 'failed', commandKey: 'a', error: 'x' });
    s = queueReducer(s, { type: 'retry' });
    expect(s.error).toBeNull();
    expect(nextToSend(s)).toEqual(msg('a'));
  });

  it('gives identical texts different keys and posts both', () => {
    let s = queueReducer(emptyQueue, { type: 'enqueue', message: msg('k1', 'same') });
    s = queueReducer(s, { type: 'enqueue', message: msg('k2', 'same') });
    expect(s.messages).toHaveLength(2);
  });

  it('a double enqueue of one message posts once', () => {
    let s = queueReducer(emptyQueue, { type: 'enqueue', message: msg('a') });
    s = queueReducer(s, { type: 'enqueue', message: msg('a') });
    expect(s.messages).toHaveLength(1);
  });

  it('ignores a result for a message that is not the one sending', () => {
    let s = queueReducer(emptyQueue, { type: 'enqueue', message: msg('a') });
    s = queueReducer(s, { type: 'started', commandKey: 'a' });
    const same = queueReducer(s, { type: 'succeeded', commandKey: 'zzz' });
    expect(same).toBe(s);
    expect(queueReducer(s, { type: 'failed', commandKey: 'zzz', error: 'e' })).toBe(s);
  });

  it('take-back removes only the failed message and resumes the rest', () => {
    let s = queueReducer(emptyQueue, { type: 'enqueue', message: msg('a') });
    s = queueReducer(s, { type: 'enqueue', message: msg('b') });
    s = queueReducer(s, { type: 'started', commandKey: 'a' });
    s = queueReducer(s, { type: 'failed', commandKey: 'a', error: 'x' });
    s = queueReducer(s, { type: 'discard', commandKey: 'a' });
    expect(s.phase).toBe('idle');
    expect(nextToSend(s)?.commandKey).toBe('b');
  });

  it('keeps the about-room choice captured with the message', () => {
    const m: QueuedMessage = { ...msg('a'), aboutRoomId: 'r1', addressedIds: ['x'] };
    const s = queueReducer(emptyQueue, { type: 'enqueue', message: m });
    expect(nextToSend(s)).toEqual(m);
  });
});

describe('persona switch gate', () => {
  it('starts nothing while paused and carries on when the switch ends, same message and key', () => {
    const s = queueReducer(emptyQueue, { type: 'enqueue', message: msg('a') });
    expect(nextToSend(s, true)).toBeNull();
    expect(nextToSend(s, false)).toEqual(msg('a'));
  });
});

describe('keyForSend', () => {
  const taken: QueuedMessage = {
    commandKey: 'old',
    body: 'hi',
    addressedIds: ['a'],
    aboutRoomId: 'r',
  };
  const gen = () => 'new';
  it('reuses the key when a message taken back is sent unchanged', () => {
    expect(keyForSend(taken, { body: 'hi', addressedIds: ['a'], aboutRoomId: 'r' }, gen)).toBe(
      'old',
    );
  });
  it('mints a new key when anything changed or nothing was taken back', () => {
    expect(keyForSend(taken, { body: 'hi!', addressedIds: ['a'], aboutRoomId: 'r' }, gen)).toBe(
      'new',
    );
    expect(keyForSend(taken, { body: 'hi', addressedIds: [], aboutRoomId: 'r' }, gen)).toBe('new');
    expect(keyForSend(taken, { body: 'hi', addressedIds: ['a'] }, gen)).toBe('new');
    expect(keyForSend(null, { body: 'hi', addressedIds: ['a'], aboutRoomId: 'r' }, gen)).toBe(
      'new',
    );
  });
});

describe('describeSendError', () => {
  it('keeps the server message for API errors and hints at the connection otherwise', () => {
    expect(describeSendError(new ApiError('forbidden', 'No access.', 403))).toBe('No access.');
    expect(describeSendError(new TypeError('Failed to fetch'))).toBe(
      'Not sent. Check your connection.',
    );
  });
});
