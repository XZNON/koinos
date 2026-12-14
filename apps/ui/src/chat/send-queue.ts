import { ApiError } from '../api/client.js';

/** One message taken out of the composer. Its `commandKey` belongs to it for its whole life, retries included (INV-24). */
export interface QueuedMessage {
  commandKey: string;
  body: string;
  addressedIds: string[];
  /** Home's "About room" choice at the moment of sending. */
  aboutRoomId?: string;
}

export interface QueueState {
  /** Oldest first. While `sending` or `failed`, the first one is the one in question. */
  messages: QueuedMessage[];
  phase: 'idle' | 'sending' | 'failed';
  error: string | null;
}

export type QueueAction =
  | { type: 'enqueue'; message: QueuedMessage }
  | { type: 'started'; commandKey: string }
  | { type: 'succeeded'; commandKey: string }
  | { type: 'failed'; commandKey: string; error: string }
  | { type: 'retry' }
  /** Drop the failed message (its text goes back to the box). */
  | { type: 'discard'; commandKey: string };

export const emptyQueue: QueueState = { messages: [], phase: 'idle', error: null };

/** Messages post one at a time, in the order sent; a failure stops the queue until Retry or take-back. */
export function queueReducer(state: QueueState, action: QueueAction): QueueState {
  const head = state.messages[0];
  switch (action.type) {
    case 'enqueue':
      if (state.messages.some((m) => m.commandKey === action.message.commandKey)) return state;
      return { ...state, messages: [...state.messages, action.message] };
    case 'started':
      if (state.phase !== 'idle' || head?.commandKey !== action.commandKey) return state;
      return { ...state, phase: 'sending' };
    case 'succeeded':
      if (state.phase !== 'sending' || head?.commandKey !== action.commandKey) return state;
      return { messages: state.messages.slice(1), phase: 'idle', error: null };
    case 'failed':
      if (state.phase !== 'sending' || head?.commandKey !== action.commandKey) return state;
      return { ...state, phase: 'failed', error: action.error };
    case 'retry':
      if (state.phase !== 'failed') return state;
      return { ...state, phase: 'idle', error: null };
    case 'discard':
      if (state.phase !== 'failed' || head?.commandKey !== action.commandKey) return state;
      return { messages: state.messages.slice(1), phase: 'idle', error: null };
  }
}

/** The message to start now, or null while one is sending, after a failure, when nothing waits, or while `paused` (a persona switch is running). */
export function nextToSend(state: QueueState, paused = false): QueuedMessage | null {
  return state.phase === 'idle' && !paused ? (state.messages[0] ?? null) : null;
}

/** The key for a new send: a message taken back to the box and sent unchanged keeps its key (INV-24). */
export function keyForSend(
  takenBack: QueuedMessage | null,
  next: Omit<QueuedMessage, 'commandKey'>,
  generate: () => string,
): string {
  const same =
    takenBack !== null &&
    takenBack.body === next.body &&
    takenBack.aboutRoomId === next.aboutRoomId &&
    takenBack.addressedIds.length === next.addressedIds.length &&
    takenBack.addressedIds.every((id, i) => id === next.addressedIds[i]);
  return same ? takenBack.commandKey : generate();
}

/** What the person reads when a send fails: the server's words for API errors, else a connection hint. */
export function describeSendError(error: unknown): string {
  return error instanceof ApiError ? error.message : 'Not sent. Check your connection.';
}
