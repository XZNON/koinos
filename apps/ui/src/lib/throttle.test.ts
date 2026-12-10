import { describe, expect, it } from 'vitest';
import { createThrottle, parseRetryAfter } from './throttle.js';
import { createPoller, queryPollMs } from './poll.js';

describe('throttle', () => {
  it('waits 5 s after the first 429, doubles on a run, caps at 60 s and resets on success', () => {
    let now = 1_000;
    const t = createThrottle(() => now);
    expect(t.waitMs()).toBe(0);
    t.limited();
    expect(t.waitMs()).toBe(5_000);
    now += 5_000;
    t.limited();
    expect(t.waitMs()).toBe(10_000);
    for (let i = 0; i < 6; i += 1) {
      now += t.waitMs();
      t.limited();
    }
    expect(t.waitMs()).toBe(60_000);
    now += 60_000;
    t.ok();
    t.limited();
    expect(t.waitMs()).toBe(5_000);
  });

  it('obeys Retry-After and tells subscribers', () => {
    const t = createThrottle(() => 0);
    let calls = 0;
    t.subscribe(() => (calls += 1));
    t.limited(12);
    expect(t.waitMs()).toBe(12_000);
    expect(calls).toBe(1);
    expect(parseRetryAfter('7')).toBe(7);
    expect(parseRetryAfter('Wed, 21 Oct 2026 07:28:00 GMT')).toBeUndefined();
    expect(parseRetryAfter(null)).toBeUndefined();
  });
});

describe('query poll visibility', () => {
  it('polls every 60 s when hidden if asked, 10 s when visible', () => {
    expect(queryPollMs(10_000, 60_000, () => true)()).toBe(10_000);
    expect(queryPollMs(10_000, 60_000, () => false)()).toBe(60_000);
  });
});

describe('poll under a 429', () => {
  it('a query poll and a feed poller never fire sooner than the throttle allows', async () => {
    const { throttle } = await import('./throttle.js');
    throttle.limited(30);
    expect(queryPollMs(10_000, 10_000, () => true)()).toBeGreaterThan(29_000);
    const delays: number[] = [];
    const poller = createPoller({
      run: () => Promise.resolve(),
      isVisible: () => true,
      isNotFound: () => false,
      onStatus: () => undefined,
      timers: {
        set: (_fn, ms) => delays.push(ms),
        clear: () => undefined,
      },
    });
    poller.start();
    expect(delays[0]).toBeGreaterThan(29_000);
    poller.stop();
  });
});
