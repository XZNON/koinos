import type { Timers } from './poll.js';

export const PRESENCE_INTERVAL_MS = 15_000;

export interface HeartbeatOptions {
  /** One heartbeat. Throws on failure. */
  beat(): Promise<void>;
  isVisible(): boolean;
  /** True when the error means access was lost (404): the heartbeat stops. */
  isNotFound(error: unknown): boolean;
  timers?: Timers;
}

const realTimers: Timers = {
  set: (fn, ms) => setTimeout(fn, ms),
  clear: (handle) => {
    clearTimeout(handle as ReturnType<typeof setTimeout>);
  },
};

/**
 * Heartbeat every 15 s while the room is visible (10 §5). A hidden tab sends nothing and checks
 * again on the next tick; a 404 stops it for good; other errors are ignored until the next tick.
 */
export function createHeartbeat(options: HeartbeatOptions): { start(): void; stop(): void } {
  const timers = options.timers ?? realTimers;
  let stopped = true;
  let handle: unknown;

  const schedule = () => {
    if (stopped) return;
    handle = timers.set(() => void tick(), PRESENCE_INTERVAL_MS);
  };
  const tick = async () => {
    if (stopped) return;
    if (options.isVisible()) {
      try {
        await options.beat();
      } catch (error) {
        if (options.isNotFound(error)) {
          stopped = true;
          return;
        }
      }
    }
    schedule();
  };

  return {
    start() {
      if (!stopped) return;
      stopped = false;
      // First beat right away so the actor shows up before the first interval.
      void tick();
    },
    stop() {
      stopped = true;
      if (handle !== undefined) timers.clear(handle);
      handle = undefined;
    },
  };
}
