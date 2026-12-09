import { describe, expect, it } from 'vitest';
import type { Actor } from './actor.js';
import { check, type RoomResource } from './check.js';
import { KoinosError } from '../errors.js';

const actorA: Actor = {
  principalId: 'p-a',
  realPrincipalId: 'p-a',
  workspaceId: 'ws-a',
  kind: 'user',
  isAdmin: false,
};

const room = (over: Partial<RoomResource>): RoomResource => ({
  kind: 'room',
  roomId: 'r1',
  workspaceId: 'ws-a',
  membership: 'direct',
  ...over,
});

function codeOf(fn: () => void): string | undefined {
  try {
    fn();
  } catch (err) {
    return err instanceof KoinosError ? err.code : 'other';
  }
  return undefined;
}

describe('check', () => {
  it('INV-02 actor of workspace A gets not_found for a room of workspace B', () => {
    const r = room({ workspaceId: 'ws-b', membership: 'direct' });
    expect(codeOf(() => check(actorA, 'room.read', r))).toBe('not_found');
    expect(codeOf(() => check(actorA, 'room.post', r))).toBe('not_found');
  });

  it('a direct member may read and post', () => {
    expect(codeOf(() => check(actorA, 'room.read', room({})))).toBeUndefined();
    expect(codeOf(() => check(actorA, 'room.post', room({})))).toBeUndefined();
  });

  it('ask_only read is not_found and post is forbidden', () => {
    const r = room({ membership: 'ask_only' });
    expect(codeOf(() => check(actorA, 'room.read', r))).toBe('not_found');
    expect(codeOf(() => check(actorA, 'room.post', r))).toBe('forbidden');
  });

  it("another person's Home (no membership row) is not_found", () => {
    const r = room({ membership: null });
    expect(codeOf(() => check(actorA, 'room.read', r))).toBe('not_found');
    expect(codeOf(() => check(actorA, 'room.post', r))).toBe('not_found');
  });
});
