import { describe, expect, it } from 'vitest';
import { type PollStatus, createPoller, nextDelayMs, statusFor } from './poll.js';

describe('nextDelayMs', () => {
  it('polls every 2 s while visible and 15 s while hidden', () => {
    expect(nextDelayMs(true, 0)).toBe(2_000);
    expect(nextDelayMs(false, 0)).toBe(15_000);
  });

  it('backs off 2, 4, 8, 16, 30 s and stays at 30 s', () => {
    const delays = [1, 2, 3, 4, 5, 6, 20].map((n) => nextDelayMs(true, n));
    expect(delays).toEqual([2_000, 4_000, 8_000, 16_000, 30_000, 30_000, 30_000]);
  });

  it('never polls a hidden tab faster than the hidden interval', () => {
    expect(nextDelayMs(false, 1)).toBe(15_000);
    expect(nextDelayMs(false, 5)).toBe(30_000);
  });
});

describe('statusFor', () => {
  it('shows Reconnecting only after two failures', () => {
    expect(statusFor(0)).toBe('live');
    expect(statusFor(1)).toBe('live');
    expect(statusFor(2)).toBe('reconnecting');
  });
});

function harness(results: (Error | null)[], visible = true) {
  const scheduled: { fn: () => void; ms: number }[] = [];
  const statuses: PollStatus[] = [];
  let calls = 0;
  const poller = createPoller({
    run: () => {
      const result = results[calls++];
      return result ? Promise.reject(result) : Promise.resolve();
    },
    isVisible: () => visible,
    isNotFound: (e) => e instanceof Error && e.message === 'not_found',
    onStatus: (s) => statuses.push(s),
    timers: {
      set: (fn, ms) => scheduled.push({ fn, ms }),
      clear: () => {
        scheduled.length = 0;
      },
    },
  });
  const fire = async () => {
    scheduled.shift()?.fn();
    await new Promise((r) => setTimeout(r, 0));
  };
  return { poller, scheduled, statuses, fire, calls: () => calls };
}

describe('createPoller', () => {
  it('reschedules at 2 s after success and backs off after failures', async () => {
    const h = harness([null, new Error('x'), new Error('x'), null]);
    h.poller.start();
    expect(h.scheduled.map((s) => s.ms)).toEqual([2_000]);
    await h.fire();
    expect(h.scheduled[0]?.ms).toBe(2_000);
    await h.fire();
    expect(h.scheduled[0]?.ms).toBe(2_000);
    await h.fire();
    expect(h.scheduled[0]?.ms).toBe(4_000);
    await h.fire();
    expect(h.scheduled[0]?.ms).toBe(2_000);
    expect(h.statuses).toEqual(['live', 'live', 'reconnecting', 'live']);
  });

  it('stops on a 404 and reports no access', async () => {
    const h = harness([new Error('not_found')]);
    h.poller.start();
    await h.fire();
    expect(h.statuses).toEqual(['no_access']);
    expect(h.scheduled).toHaveLength(0);
    expect(h.calls()).toBe(1);
  });

  it('does not poll after stop', () => {
    const h = harness([null, null]);
    h.poller.start();
    h.poller.stop();
    expect(h.scheduled).toHaveLength(0);
  });
});
