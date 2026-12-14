import type { QueuedMessage } from './send-queue.js';

/**
 * When the composer unmounts with messages still queued, they post in order after the one in flight,
 * each with its own key, only while `sameActor()` says the person who wrote them is still acting, and
 * stop at the first failure.
 */
export async function drainQueue(input: {
  /** Settles true when the message in flight was stored, false when it failed; null when none is. */
  inFlight: Promise<boolean> | null;
  waiting: readonly QueuedMessage[];
  post: (message: QueuedMessage) => Promise<unknown>;
  /** Resolves true to post, false to stop; may wait for the session to settle. */
  sameActor: () => boolean | Promise<boolean>;
}): Promise<void> {
  if (input.inFlight && !(await input.inFlight)) return;
  for (const message of input.waiting) {
    if (!(await input.sameActor())) return;
    try {
      await input.post(message);
    } catch {
      return;
    }
  }
}
