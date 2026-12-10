import { describe, expect, it } from 'vitest';
import { GatewayError } from './errors.js';
import { withPause } from './pause.js';

const down = () => new GatewayError('provider_unavailable', 'down');

function harness(failures: number, pauseMaxSeconds = 300) {
  let clock = 0;
  const sleeps: number[] = [];
  const calls: string[] = [];
  let tries = 0;
  const run = (signal?: AbortSignal) =>
    withPause({
      pauseMaxSeconds,
      now: () => clock,
      sleep: (ms) => {
        sleeps.push(ms / 1000);
        clock += ms;
        return Promise.resolve();
      },
      signal,
      attempt: () => {
        tries++;
        return tries <= failures ? Promise.reject(down()) : Promise.resolve('ok');
      },
      onPause: () => Promise.resolve(void calls.push('pause')),
      onResume: () => Promise.resolve(void calls.push('resume')),
    });
  return { run, sleeps, calls, tries: () => tries };
}

describe('withPause', () => {
  it('backs off 2, 4, 8, 16, 30, 30 s and resumes on the first success', async () => {
    const h = harness(6);
    await expect(h.run()).resolves.toBe('ok');
    expect(h.sleeps).toEqual([2, 4, 8, 16, 30, 30]);
    expect(h.calls).toEqual(['pause', 'resume']);
  });

  it('cuts the last sleep short so the pause never outlasts pause_max_seconds', async () => {
    const h = harness(1000, 50);
    await expect(h.run()).rejects.toMatchObject({ code: 'provider_unavailable' });
    expect(h.sleeps).toEqual([2, 4, 8, 16, 20]);
  });

  it('does not pause when the first attempt works', async () => {
    const h = harness(0);
    await expect(h.run()).resolves.toBe('ok');
    expect(h.calls).toEqual([]);
  });

  it('gives up once the pause has lasted pause_max_seconds, without resuming', async () => {
    const h = harness(1000, 60);
    await expect(h.run()).rejects.toMatchObject({ code: 'provider_unavailable' });
    expect(h.sleeps).toEqual([2, 4, 8, 16, 30]);
    expect(h.calls).toEqual(['pause']);
  });

  it('an abort ends the loop with no further attempt', async () => {
    const abort = new AbortController();
    let tries = 0;
    await expect(
      withPause({
        signal: abort.signal,
        sleep: () => Promise.resolve(abort.abort()),
        attempt: () => {
          tries++;
          return Promise.reject(down());
        },
        onPause: () => Promise.resolve(),
        onResume: () => Promise.resolve(),
      }),
    ).rejects.toBeDefined();
    expect(tries).toBe(2);
  });

  it('other errors pass through untouched', async () => {
    await expect(
      withPause({
        attempt: () => Promise.reject(new GatewayError('forbidden', 'no')),
        onPause: () => Promise.resolve(),
        onResume: () => Promise.resolve(),
      }),
    ).rejects.toMatchObject({ code: 'forbidden' });
  });
});
