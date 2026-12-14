import { describe, expect, it } from 'vitest';
import { drainQueue } from './drain.js';
import type { QueuedMessage } from './send-queue.js';

const m = (k: string): QueuedMessage => ({ commandKey: k, body: k, addressedIds: [] });

describe('drainQueue', () => {
  it('posts the rest in order after the one in flight, with their own keys', async () => {
    const sent: string[] = [];
    await drainQueue({
      inFlight: Promise.resolve(true),
      waiting: [m('b'), m('c')],
      post: (x) => Promise.resolve(sent.push(x.commandKey)),
      sameActor: () => true,
    });
    expect(sent).toEqual(['b', 'c']);
  });

  it('waits for the one in flight before the next', async () => {
    const order: string[] = [];
    let done!: (ok: boolean) => void;
    const inFlight = new Promise<boolean>((r) => (done = r));
    const run = drainQueue({
      inFlight,
      waiting: [m('b')],
      post: (x) => Promise.resolve(order.push(x.commandKey)),
      sameActor: () => true,
    });
    await Promise.resolve();
    expect(order).toEqual([]);
    done(true);
    await run;
    expect(order).toEqual(['b']);
  });

  it('stops when the one in flight failed', async () => {
    const sent: string[] = [];
    await drainQueue({
      inFlight: Promise.resolve(false),
      waiting: [m('b')],
      post: (x) => Promise.resolve(sent.push(x.commandKey)),
      sameActor: () => true,
    });
    expect(sent).toEqual([]);
  });

  it('stops at the first failure', async () => {
    const sent: string[] = [];
    await drainQueue({
      inFlight: null,
      waiting: [m('b'), m('c'), m('d')],
      post: (x) => {
        sent.push(x.commandKey);
        return x.commandKey === 'b' ? Promise.reject(new Error('x')) : Promise.resolve();
      },
      sameActor: () => true,
    });
    expect(sent).toEqual(['b']);
  });

  it('never posts as another actor', async () => {
    const sent: string[] = [];
    let actor = 'asha';
    await drainQueue({
      inFlight: null,
      waiting: [m('b'), m('c')],
      post: (x) => {
        sent.push(x.commandKey);
        actor = 'ben';
        return Promise.resolve();
      },
      sameActor: () => actor === 'asha',
    });
    expect(sent).toEqual(['b']);
  });
});
