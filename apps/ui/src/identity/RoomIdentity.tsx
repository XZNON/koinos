import { useMemo, type ReactNode } from 'react';
import { useRoomDetail } from '../api/places.js';
import { resolveRoom } from './assign.js';
import { Slots } from './context.js';

/**
 * Resolves the room's colours once (members and master, in id order) so every reader agrees; leaf
 * components pass only a principal id. Outside a room the base slot is used.
 */
export function RoomIdentity({ roomId, children }: { roomId: string; children: ReactNode }) {
  const detail = useRoomDetail(roomId);
  const slots = useMemo(() => {
    const room = detail.data;
    if (!room) return undefined;
    const who = room.members.map((m) => ({ id: m.principal.id, kind: m.principal.kind }));
    if (room.master) who.push({ id: room.master.id, kind: room.master.kind });
    return resolveRoom(who);
  }, [detail.data]);
  return <Slots.Provider value={slots}>{children}</Slots.Provider>;
}
