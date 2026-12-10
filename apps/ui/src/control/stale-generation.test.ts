import { describe, expect, it } from 'vitest';
import { ApiError } from '../api/client.js';
import { CONTROL_CHANGED, controlChangedNotice, waitingLines } from './stale-generation.js';

describe('controlChangedNotice (INV-22)', () => {
  it('says "Control changed" for a stale generation and nothing for other errors', () => {
    expect(controlChangedNotice(new ApiError('stale_generation', 'stale', 409))).toBe(
      CONTROL_CHANGED,
    );
    expect(CONTROL_CHANGED).toMatch(/^Control changed/);
    expect(CONTROL_CHANGED).toMatch(/nothing you typed was lost/i);
    expect(controlChangedNotice(new ApiError('conflict', 'x', 409))).toBeNull();
    expect(controlChangedNotice(new ApiError('forbidden', 'x', 403))).toBeNull();
    expect(controlChangedNotice(new Error('network'))).toBeNull();
    expect(controlChangedNotice(null)).toBeNull();
  });
});

describe('waitingLines', () => {
  it('names the live attempts and the dispatching sends', () => {
    expect(
      waitingLines({
        attempts: [{ taskId: 't1', attemptNo: 2, title: 'Draft the plan' }],
        dispatchingActionIds: ['a1', 'a2'],
      }),
    ).toEqual(['Draft the plan (attempt 2)', '2 sends being delivered']);
    expect(waitingLines({ attempts: [], dispatchingActionIds: ['a1'] })).toEqual([
      '1 send being delivered',
    ]);
    expect(waitingLines(undefined)).toEqual([]);
  });
});
