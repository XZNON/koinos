import type { PollStatus } from './poll.js';

export type RoomView = 'not_found' | 'lost_access' | 'failed' | 'loading' | 'ready';

export interface RoomViewInput {
  roomNotFound: boolean;
  messagesNotFound: boolean;
  roomFailed: boolean;
  messagesFailed: boolean;
  loading: boolean;
  pollStatus: PollStatus;
}

/**
 * A 404 on first load is the "Not found or no access" page (10 §1). Only a feed 404 while
 * polling means access was lost and shows "You no longer have access to this room" (10 §5).
 */
export function roomView(input: RoomViewInput): RoomView {
  if (input.roomNotFound || input.messagesNotFound) return 'not_found';
  if (input.pollStatus === 'no_access') return 'lost_access';
  if (input.roomFailed || input.messagesFailed) return 'failed';
  if (input.loading) return 'loading';
  return 'ready';
}
