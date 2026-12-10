import type { HandoffWaitingFor } from '@koinos/contracts';
import { ApiError } from '../api/client.js';

export const CONTROL_CHANGED =
  'Control changed while you were working. Nothing you typed was lost; the page now shows the latest.';

/**
 * The notice for a `409 stale_generation` (INV-22, 10 §4.5), or null for any other error. The caller
 * keeps what was typed and refetches; the retry then carries the generation the server shows.
 */
export function controlChangedNotice(error: unknown): string | null {
  return error instanceof ApiError && error.code === 'stale_generation' ? CONTROL_CHANGED : null;
}

/** The lines of the transfer banner: what the transfer waits for (10 §4.5). */
export function waitingLines(waitingFor: HandoffWaitingFor | undefined): string[] {
  if (!waitingFor) return [];
  const lines = waitingFor.attempts.map((a) => `${a.title} (attempt ${a.attemptNo})`);
  const sends = waitingFor.dispatchingActionIds.length;
  if (sends > 0) lines.push(`${sends} ${sends === 1 ? 'send' : 'sends'} being delivered`);
  return lines;
}
