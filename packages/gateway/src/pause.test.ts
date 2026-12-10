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
      sleep: async (ms) => {
        sleeps.push(ms / 1000);
        clock += ms;
      },
      signal,
      attempt: async () => {
        tries++;
        if (tries <= failures) throw down();
        return 'ok';
      },
      onPause: async () => void calls.push('pause'),
      onResume: async () => void calls.push('resume'),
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
        sleep: async () => abort.abort(),
        attempt: async () => {
          tries++;
          throw down();
        },
        onPause: async () => {},
        onResume: async () => {},
      }),
    ).rejects.toBeDefined();
    expect(tries).toBe(2);
  });

  it('other errors pass through untouched', async () => {
    await expect(
      withPause({
        attempt: async () => {
          throw new GatewayError('forbidden', 'no');
        },
        onPause: async () => {},
        onResume: async () => {},
      }),
    ).rejects.toMatchObject({ code: 'forbidden' });
  });
});
