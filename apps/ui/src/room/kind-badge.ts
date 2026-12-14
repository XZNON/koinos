import type { RoomKind } from '@koinos/contracts';

/** The kind label shown in the room header and on the House room list. */
export const KIND_BADGE: Partial<Record<RoomKind, string>> = {
  room: 'Room',
  private: 'Private room',
  workroom: 'Workroom',
};
