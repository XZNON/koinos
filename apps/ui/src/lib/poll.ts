/** Polling policy of 10 §5 and 02: 2 s while visible, 15 s hidden, back off on errors, stop on 404. */
export const VISIBLE_INTERVAL_MS = 2_000;
export const HIDDEN_INTERVAL_MS = 15_000;
export const BACKOFF_MS = [2_000, 4_000, 8_000, 16_000, 30_000] as const;
export const RECONNECT_AFTER_FAILURES = 2;

export type PollStatus = 'live' | 'reconnecting' | 'no_access';

/** Delay before the next poll, given how many polls in a row have failed. */
export function nextDelayMs(visible: boolean, failures: number): number {
  const interval = visible ? VISIBLE_INTERVAL_MS : HIDDEN_INTERVAL_MS;
  if (failures <= 0) return interval;
  const backoff = BACKOFF_MS[Math.min(failures, BACKOFF_MS.length) - 1] ?? 30_000;
  return Math.max(interval, backoff);
}

export function statusFor(failures: number): PollStatus {
  return failures >= RECONNECT_AFTER_FAILURES ? 'reconnecting' : 'live';
}

export interface Timers {
  set(fn: () => void, ms: number): unknown;
  clear(handle: unknown): void;
}

export interface PollerOptions {
  /** One poll. Throws on failure. */
  run(): Promise<void>;
  isVisible(): boolean;
  /** True when the error means the viewer lost access (HTTP 404): polling stops. */
  isNotFound(error: unknown): boolean;
  onStatus(status: PollStatus): void;
  timers?: Timers;
}

const realTimers: Timers = {
  set: (fn, ms) => setTimeout(fn, ms),
  clear: (handle) => {
    clearTimeout(handle as ReturnType<typeof setTimeout>);
  },
};

/** A self-rescheduling poll loop. `start` schedules the first poll after one interval. */
export function createPoller(options: PollerOptions): { start(): void; stop(): void } {
  const timers = options.timers ?? realTimers;
  let failures = 0;
  let stopped = true;
  let handle: unknown;

  const schedule = () => {
    if (stopped) return;
    handle = timers.set(() => void tick(), nextDelayMs(options.isVisible(), failures));
  };

  const tick = async () => {
    if (stopped) return;
    try {
      await options.run();
      failures = 0;
    } catch (error) {
      if (options.isNotFound(error)) {
        stopped = true;
        options.onStatus('no_access');
        return;
      }
      failures += 1;
    }
    if (stopped) return;
    options.onStatus(statusFor(failures));
    schedule();
  };

  return {
    start() {
      if (!stopped) return;
      stopped = false;
      failures = 0;
      schedule();
    },
    stop() {
      stopped = true;
      if (handle !== undefined) timers.clear(handle);
      handle = undefined;
    },
  };
}
