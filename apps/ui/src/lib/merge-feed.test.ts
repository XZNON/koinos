import { describe, expect, it } from 'vitest';
import { mergeBySeq, nextCursor } from './merge-feed.js';

const row = (seq: number, body = String(seq)) => ({ seq, body });

describe('mergeBySeq', () => {
  it('keeps seq order whatever the arrival order', () => {
    expect(mergeBySeq([row(3), row(1)], [row(2), row(5), row(4)]).map((r) => r.seq)).toEqual([
      1, 2, 3, 4, 5,
    ]);
  });

  it('tolerates redelivery: duplicates are ignored and the first copy wins', () => {
    const merged = mergeBySeq([row(1, 'first')], [row(1, 'again'), row(2), row(2)]);
    expect(merged).toEqual([row(1, 'first'), row(2)]);
  });

  it('does not mutate its inputs', () => {
    const existing = [row(2)];
    mergeBySeq(existing, [row(1)]);
    expect(existing).toEqual([row(2)]);
  });
});

describe('nextCursor', () => {
  it('is the highest seq seen and never moves backwards', () => {
    expect(nextCursor(4, [row(2), row(7), row(5)])).toBe(7);
    expect(nextCursor(9, [row(2)])).toBe(9);
    expect(nextCursor(0, [])).toBe(0);
  });
});
