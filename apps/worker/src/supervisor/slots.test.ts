import { describe, expect, it } from 'vitest';
import { Slots } from './slots.js';

describe('Slots', () => {
  it('INV-27 slot n runs as uid/gid 20000+n; two live runs never share a slot; never the supervisor uid', () => {
    const slots = new Slots(3);
    const a = slots.acquire();
    const b = slots.acquire();
    const c = slots.acquire();
    expect([a?.uid, b?.uid, c?.uid]).toEqual([20000, 20001, 20002]);
    expect([a?.gid, b?.gid, c?.gid]).toEqual([20000, 20001, 20002]);
    expect(slots.acquire()).toBeNull();
    expect(slots.free).toBe(0);
    for (const s of [a, b, c]) expect(s?.uid).not.toBe(process.getuid?.());
    if (b) slots.release(b);
    expect(slots.acquire()?.uid).toBe(20001);
  });
});
