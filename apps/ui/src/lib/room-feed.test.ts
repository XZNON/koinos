import type { EventDto } from '@koinos/contracts';
import { describe, expect, it } from 'vitest';
import { type FeedSource, createFeedHub } from './room-feed.js';

function event(seq: number, subjectKind = 'message'): EventDto {
  return { seq, subjectKind, kind: `${subjectKind}.created` } as unknown as EventDto;
}

function harness() {
  const log: number[] = [];
  const queue: EventDto[] = [event(1), event(2)];
  const source: FeedSource = {
    events: (_roomId, after) => {
      log.push(after);
      return Promise.resolve({ items: queue.filter((e) => e.seq > after), hasMore: false });
    },
  };
  const scheduled: { fn: () => void; ms: number; handle: number }[] = [];
  let nextHandle = 0;
  const timers = {
    set: (fn: () => void, ms: number) => {
      const handle = (nextHandle += 1);
      scheduled.push({ fn, ms, handle });
      return handle;
    },
    clear: (handle: unknown) => {
      const i = scheduled.findIndex((s) => s.handle === handle);
      if (i >= 0) scheduled.splice(i, 1);
    },
  };
  const hub = createFeedHub({ isVisible: () => true, timers, graceMs: 3_000 });
  const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
  return { hub, source, log, queue, scheduled, flush };
}

describe('room feed hub', () => {
  it('reads a room once for any number of listeners', async () => {
    const h = harness();
    const seen: number[][] = [[], [], [], []];
    for (const bucket of seen) {
      h.hub.subscribe(h.source, 'r1', {
        onEvents: (events) => bucket.push(...events.map((e) => e.seq)),
      });
    }
    await h.flush();
    expect(h.log).toEqual([0]);
    expect(seen).toEqual([
      [1, 2],
      [1, 2],
      [1, 2],
      [1, 2],
    ]);
  });

  it('one poll tick is one request however many listeners follow, and all see new events', async () => {
    const h = harness();
    const a: number[] = [];
    const b: number[] = [];
    h.hub.subscribe(h.source, 'r1', { onEvents: (e) => a.push(...e.map((x) => x.seq)) });
    h.hub.subscribe(h.source, 'r1', { onEvents: (e) => b.push(...e.map((x) => x.seq)) });
    await h.flush();
    h.queue.push(event(3));
    const tick = h.scheduled.find((s) => s.ms === 2_000);
    tick?.fn();
    await h.flush();
    expect(h.log).toEqual([0, 2]);
    expect(a).toEqual([1, 2, 3]);
    expect(b).toEqual([1, 2, 3]);
  });

  it('replays history to a late listener without another request, and marks it as replay', async () => {
    const h = harness();
    h.hub.subscribe(h.source, 'r1', { onEvents: () => undefined });
    await h.flush();
    const calls: { seqs: number[]; replay: boolean }[] = [];
    h.hub.subscribe(h.source, 'r1', {
      onEvents: (e, replay) => calls.push({ seqs: e.map((x) => x.seq), replay }),
    });
    expect(calls).toEqual([{ seqs: [1, 2], replay: true }]);
    expect(h.log).toEqual([0]);
  });

  it('keeps the feed through a quick unmount and remount, and stops it after the grace time', async () => {
    const h = harness();
    const off = h.hub.subscribe(h.source, 'r1', { onEvents: () => undefined });
    await h.flush();
    off();
    h.hub.subscribe(h.source, 'r1', { onEvents: () => undefined });
    expect(h.log).toEqual([0]);

    const off2 = h.hub.subscribe(h.source, 'r2', { onEvents: () => undefined });
    await h.flush();
    off2();
    const grace = h.scheduled.find((s) => s.ms === 3_000);
    grace?.fn();
    h.hub.subscribe(h.source, 'r2', { onEvents: () => undefined });
    await h.flush();
    expect(h.log.filter((after) => after === 0)).toHaveLength(3);
  });
});
