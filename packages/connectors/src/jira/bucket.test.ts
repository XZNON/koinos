import { describe, expect, it } from 'vitest';
import { createBucket } from './bucket.js';

describe('bucket (09 §3.5)', () => {
  it('lets 5 requests a second through per installation and delays the rest', async () => {
    let now = 0;
    const slept: number[] = [];
    const bucket = createBucket(5, {
      now: () => now,
      sleep: (ms) => {
        slept.push(ms);
        now += ms;
        return Promise.resolve();
      },
    });
    for (let i = 0; i < 6; i += 1) await bucket.acquire('a');
    expect(now).toBe(1000);
    expect(slept).toHaveLength(5);
    // another installation has its own budget
    now = 0;
    const before = slept.length;
    await bucket.acquire('b');
    expect(slept).toHaveLength(before);
  });
});
