import { useParams } from 'react-router';
import { useRoomDetail } from '../api/places.js';
import { useRoomChat } from '../api/queries.js';
import { ControlBar } from '../control/ControlBar.js';
import { Composer } from '../chat/Composer.js';
import { MessageList } from '../chat/MessageList.js';
import { RoomFrame } from '../room/RoomSide.js';
import { NotFound } from './NotFound.js';

/** Chat part of a room: header, message list in server order, composer, feed poll. */
export function RoomChat({ roomId }: { roomId: string }) {
  const chat = useRoomChat(roomId);
  const detail = useRoomDetail(roomId);

  if (chat.view === 'not_found') return <NotFound />;
  if (chat.view === 'lost_access')
    return <p className="p-6 text-sm">You no longer have access to this room</p>;
  if (chat.view === 'failed')
    return <p className="p-6 text-sm text-red-700">Could not load this room. Reload to retry.</p>;
  if (chat.view === 'loading' || !chat.room)
    return <p className="p-6 text-sm text-gray-500">Loading…</p>;

  return (
    <section className="flex h-full flex-col">
      <h1 className="border-b border-gray-200 px-4 py-2 text-base font-semibold">
        {chat.room.name}
      </h1>
      {detail.data && (
        <ControlBar
          target={{
            kind: 'room',
            id: roomId,
            roomId,
            controller: detail.data.controller,
            controlGeneration: detail.data.controlGeneration,
            ownershipGeneration: detail.data.ownershipGeneration,
            offerControl: detail.data.viewerCan.offerControl,
            openHandoff: detail.data.openHandoff,
          }}
        />
      )}
      {chat.reconnecting && (
        <div role="status" className="bg-yellow-100 px-4 py-1 text-xs">
          Reconnecting…
        </div>
      )}
      <div className="flex-1 overflow-y-auto">
        <MessageList messages={chat.messages} roomId={roomId} />
      </div>
      <Composer roomId={roomId} />
    </section>
  );
}

export function Room() {
  const { roomId } = useParams();
  if (!roomId) return <NotFound />;
  return (
    <RoomFrame key={roomId} roomId={roomId}>
      <RoomChat roomId={roomId} />
    </RoomFrame>
  );
}
