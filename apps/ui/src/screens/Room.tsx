import { Lock, TriangleAlert, WifiOff } from 'lucide-react';
import { useState } from 'react';
import { useParams } from 'react-router';
import { useRoomDetail } from '../api/places.js';
import { useRoomChat, useSession } from '../api/queries.js';
import { ControlBar } from '../control/ControlBar.js';
import { Composer } from '../chat/Composer.js';
import { MessageList } from '../chat/MessageList.js';
import { RoomFrame } from '../room/RoomSide.js';
import { EmptyState, Spinner } from '../ui/index.js';
import { NotFound } from './NotFound.js';

/**
 * Chat part of a room: title (Home only; a room's frame carries its own), control bar, message list
 * in server order, composer, feed poll.
 */
export function RoomChat({ roomId, showTitle = true }: { roomId: string; showTitle?: boolean }) {
  const chat = useRoomChat(roomId);
  // Queued messages belong to the person who wrote them: a persona switch remounts the composer.
  const actorId = useSession().data?.actor.id ?? '';
  const detail = useRoomDetail(roomId);
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null);

  if (chat.view === 'not_found') return <NotFound />;
  if (chat.view === 'lost_access')
    return (
      <EmptyState
        icon={Lock}
        title="You no longer have access to this room"
        className="h-full justify-center"
      />
    );
  if (chat.view === 'failed')
    return (
      <EmptyState
        icon={TriangleAlert}
        title="Could not load this room. Reload to retry."
        className="h-full justify-center"
      />
    );
  if (chat.view === 'loading' || !chat.room)
    return (
      <div className="flex h-full items-center justify-center gap-2 p-6 text-sm text-ink-muted">
        <Spinner size={16} />
        Loading…
      </div>
    );

  return (
    <section className="flex h-full flex-col bg-chat">
      {showTitle && (
        <h1 className="truncate border-b border-line px-4 py-3 text-base font-semibold text-ink-strong">
          {chat.room.name}
        </h1>
      )}
      {detail.data?.purpose && (
        <p
          data-testid="room-purpose"
          className="border-b border-line px-4 py-1 text-xs text-ink-muted"
        >
          {detail.data.purpose}
          {detail.data.proposedBy && ` · Set up by ${detail.data.proposedBy.displayName} (Agent)`}
        </p>
      )}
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
        <div
          role="status"
          className="flex items-center gap-2 border-b border-transparent bg-warning-soft px-4 py-1.5 text-xs text-warning-ink"
        >
          <WifiOff aria-hidden size={14} strokeWidth={1.5} absoluteStrokeWidth />
          Reconnecting…
        </div>
      )}
      <div ref={setScroller} className="flex-1 overflow-y-auto overscroll-contain">
        <MessageList messages={chat.messages} roomId={roomId} scroller={scroller} />
      </div>
      <Composer key={actorId} roomId={roomId} actorId={actorId} />
    </section>
  );
}

export function Room() {
  const { roomId } = useParams();
  if (!roomId) return <NotFound />;
  return (
    <RoomFrame key={roomId} roomId={roomId}>
      <RoomChat roomId={roomId} showTitle={false} />
    </RoomFrame>
  );
}
