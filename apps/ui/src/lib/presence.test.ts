import { describe, expect, it } from 'vitest';
import type { Timers } from './poll.js';
import { PRESENCE_INTERVAL_MS, createHeartbeat } from './presence.js';

function fakeTimers() {
  const pending: { fn: () => void; ms: number; id: number }[] = [];
  let next = 0;
  const timers: Timers = {
    set: (fn, ms) => {
      const id = next++;
      pending.push({ fn, ms, id });
      return id;
    },
    clear: (handle) => {
      const i = pending.findIndex((p) => p.id === handle);
      if (i >= 0) pending.splice(i, 1);
    },
  };
  const fire = async () => {
    pending.shift()?.fn();
    await settle();
  };
  return { timers, pending, fire };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('presence heartbeat', () => {
  it('beats now and every 15 s while visible', async () => {
    const t = fakeTimers();
    let beats = 0;
    const hb = createHeartbeat({
      beat: () => Promise.resolve(void beats++),
      isVisible: () => true,
      isNotFound: () => false,
      timers: t.timers,
    });
    hb.start();
    await settle();
    expect(beats).toBe(1);
    expect(t.pending[0]?.ms).toBe(PRESENCE_INTERVAL_MS);
    await t.fire();
    expect(beats).toBe(2);
  });

  it('sends nothing while hidden but keeps checking', async () => {
    const t = fakeTimers();
    let beats = 0;
    let visible = false;
    const hb = createHeartbeat({
      beat: () => Promise.resolve(void beats++),
      isVisible: () => visible,
      isNotFound: () => false,
      timers: t.timers,
    });
    hb.start();
    await settle();
    expect(beats).toBe(0);
    expect(t.pending).toHaveLength(1);
    visible = true;
    await t.fire();
    expect(beats).toBe(1);
  });

  it('stops on 404 and on stop()', async () => {
    const t = fakeTimers();
    createHeartbeat({
      beat: () => Promise.reject(new Error('404')),
      isVisible: () => true,
      isNotFound: () => true,
      timers: t.timers,
    }).start();
    await settle();
    expect(t.pending).toHaveLength(0);

    const t2 = fakeTimers();
    const hb2 = createHeartbeat({
      beat: () => Promise.resolve(),
      isVisible: () => true,
      isNotFound: () => false,
      timers: t2.timers,
    });
    hb2.start();
    await settle();
    hb2.stop();
    expect(t2.pending).toHaveLength(0);
  });
});
