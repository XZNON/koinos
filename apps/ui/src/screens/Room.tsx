import { useIsDesktop } from '../shell/useIsDesktop.js';
import { WelcomeCard } from '../help/index.js';
import { PanelRightClose, PanelRightOpen, Lock, TriangleAlert, WifiOff } from 'lucide-react';
import { useState } from 'react';
import { useParams } from 'react-router';
import { useRoomDetail } from '../api/places.js';
import { useRoomChat, useSession } from '../api/queries.js';
import { ControlBar } from '../control/ControlBar.js';
import { mentionables } from '../chat/mentions.js';
import { Composer } from '../chat/Composer.js';
import { MessageList } from '../chat/MessageList.js';
import { RoomFrame } from '../room/RoomSide.js';
import { EmptyState, Spinner, IconButton, cx } from '../ui/index.js';
import { NotFound } from './NotFound.js';

/**
 * Chat part of a room: title (Home only; a room's frame carries its own), control bar, message list
 * in server order, composer, feed poll.
 */
export function RoomChat({
  roomId,
  showTitle = true,
  focus = false,
  toggleFocus,
}: {
  roomId: string;
  showTitle?: boolean;
  focus?: boolean;
  toggleFocus?: () => void;
}) {
  const chat = useRoomChat(roomId);
  const desktop = useIsDesktop();
  const panelLabel = focus || !desktop ? 'Show panels' : 'Focus on chat';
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
    <section className={cx('chat flex h-full flex-col bg-chat', focus && 'chat-focus')}>
      <div className={showTitle ? 'home-title' : 'room-control'}>
        {showTitle && (
          <div className="flex items-center gap-2">
            <h1 className="truncate text-lg font-semibold tracking-tight text-ink-strong">
              {chat.room.name}
            </h1>
            <span className="flex items-center gap-1 text-xs text-ink-muted">
              <Lock aria-hidden size={12} absoluteStrokeWidth strokeWidth={1.5} />
              Private
            </span>
          </div>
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
        {toggleFocus && (
          <IconButton
            label={panelLabel}
            title={panelLabel}
            aria-pressed={desktop ? focus : undefined}
            onClick={toggleFocus}
          >
            {focus || !desktop ? (
              <PanelRightOpen aria-hidden size={17} absoluteStrokeWidth strokeWidth={1.5} />
            ) : (
              <PanelRightClose aria-hidden size={17} absoluteStrokeWidth strokeWidth={1.5} />
            )}
          </IconButton>
        )}
      </div>
      {detail.data?.purpose && (
        <p
          data-testid="room-purpose"
          className="border-b border-line px-4 py-1 text-xs text-ink-muted"
        >
          {detail.data.purpose}
          {detail.data.proposedBy && ` · Set up by ${detail.data.proposedBy.displayName} (Agent)`}
        </p>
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
      <div
        ref={setScroller}
        className="chat-scroll min-h-0 flex-1 overflow-y-auto overscroll-contain"
      >
        <div className="chat-content">
          {showTitle && <WelcomeCard />}
          <MessageList
            hasAgents={!!detail.data && mentionables(detail.data).length > 0}
            messages={chat.messages}
            roomId={roomId}
            scroller={scroller}
          />
        </div>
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
