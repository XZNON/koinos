import { describe, expect, it } from 'vitest';
import { PresenceStore } from './store.js';

describe('PresenceStore', () => {
  it('a principal drops out after 30 s', () => {
    let t = 1_000_000;
    const store = new PresenceStore(() => t);
    store.beat('r1', 'p1');
    expect(store.present('r1')).toEqual(['p1']);
    t += 29_000;
    expect(store.present('r1')).toEqual(['p1']);
    t += 1_001;
    expect(store.present('r1')).toEqual([]);
  });

  it('a new heartbeat renews the window', () => {
    let t = 0;
    const store = new PresenceStore(() => t);
    store.beat('r1', 'p1');
    t += 20_000;
    store.beat('r1', 'p1');
    t += 20_000;
    expect(store.present('r1')).toEqual(['p1']);
  });

  it('pruning keeps the map bounded', () => {
    let t = 0;
    const store = new PresenceStore(() => t);
    for (let i = 0; i < 100; i++) {
      store.beat(`room-${i}`, `p-${i}`);
      t += 31_000;
    }
    expect(store.size()).toBe(1);
  });

  it('rooms are separate', () => {
    const store = new PresenceStore(() => 5);
    store.beat('r1', 'p1');
    expect(store.present('r2')).toEqual([]);
  });
});
