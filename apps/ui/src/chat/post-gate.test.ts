import { describe, expect, it } from 'vitest';
import { emptyQueue, nextToSend, queueReducer } from './send-queue.js';
import { postGate, type GateInput } from './post-gate.js';

const ok: GateInput = {
  switching: false,
  session: { status: 'success', isInvalidated: false, actorId: 'asha' },
  composerActorId: 'asha',
};

describe('postGate', () => {
  it('posts when the session is fresh and names the writer', () => {
    expect(postGate(ok)).toBe('post');
  });
  it('waits while a persona switch is pending', () => {
    expect(postGate({ ...ok, switching: true })).toBe('wait');
  });
  it('stops after a failed refetch following a switch', () => {
    expect(postGate({ ...ok, session: { status: 'error', isInvalidated: false } })).toBe('stop');
    expect(
      postGate({ ...ok, session: { status: 'error', isInvalidated: true, actorId: 'asha' } }),
    ).toBe('stop');
  });
  it('after a Forge 404 reset it waits for the refetch, then stops if the actor changed', () => {
    const invalidated = { status: 'success', isInvalidated: true, actorId: 'asha' } as const;
    expect(postGate({ ...ok, session: invalidated })).toBe('wait');
    expect(
      postGate({ ...ok, session: { ...invalidated, isInvalidated: false, actorId: 'ben' } }),
    ).toBe('stop');
  });
  it('a routine invalidation then success resumes the same message with the same key', () => {
    let s = queueReducer(emptyQueue, {
      type: 'enqueue',
      message: { commandKey: 'k', body: 'hi', addressedIds: [] },
    });
    const gate = (g: GateInput) => postGate(g) !== 'post';
    const invalidated: GateInput = { ...ok, session: { ...ok.session!, isInvalidated: true } };
    expect(nextToSend(s, gate(invalidated))).toBeNull();
    expect(nextToSend(s, gate(ok))?.commandKey).toBe('k');
    s = queueReducer(s, { type: 'started', commandKey: 'k' });
    expect(s.messages[0]?.body).toBe('hi');
  });
  it('waits while the session has no data yet', () => {
    expect(postGate({ ...ok, session: undefined })).toBe('wait');
    expect(postGate({ ...ok, session: { status: 'pending', isInvalidated: false } })).toBe('wait');
  });
});
