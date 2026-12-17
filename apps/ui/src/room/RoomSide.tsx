import type { ReactNode } from 'react';
import { ArrowLeft, Hash, X } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { useRoomDetail, useRoomPresence } from '../api/places.js';
import { avatarKind } from '../chat/avatar-kind.js';
import { RoomIdentity } from '../identity/index.js';
import { InfoTip } from '../help/index.js';
import { attribute } from '../lib/attribution.js';
import { useIsDesktop } from '../shell/useIsDesktop.js';
import { Avatar, Badge, tabClass } from '../ui/index.js';
import { escapeBelongsToOverlay } from './escape.js';
import { KIND_BADGE } from './kind-badge.js';
import { ROOM_PANELS } from './panels/index.js';

/** Who is in the room right now (10 §5): a heartbeat every 15 s, read with the 2 s poll. Shown as an avatar stack; the names stay as text. */
function PresenceStack({ roomId }: { roomId: string }) {
  const present = useRoomPresence(roomId);
  if (!present.data || present.data.length === 0) return null;
  const shown = present.data.slice(0, 5);
  const more = present.data.length - shown.length;
  const names = present.data.map((p) => attribute(p).name).join(', ');
  return (
    <div data-testid="presence" className="flex shrink-0 items-center gap-2 text-xs text-ink-muted">
      <span className="sr-only">Here now: {names}</span>
      <span aria-hidden className="hidden sm:inline">
        Here now
      </span>
      <span aria-hidden title={names} className="flex -space-x-1.5">
        {shown.map((p) => (
          <Avatar
            key={p.id}
            name={attribute(p).name}
            id={p.id}
            kind={avatarKind(p)}
            size={24}
            className="ring-2 ring-header"
          />
        ))}
        {more > 0 && (
          <span className="z-10 flex size-6 items-center justify-center rounded-full bg-sunken text-[10px] font-medium text-ink ring-2 ring-header">
            +{more}
          </span>
        )}
      </span>
    </div>
  );
}

/**
 * Header (name, kind badge, presence), panel tabs and the selected side panel around a room's chat
 * (10 §2). Nothing renders around the chat until the room has loaded once, so a room the viewer
 * cannot read shows only "Not found or no access" (10 §1). After access is lost the frame stays,
 * with the chat's notice.
 */
export function RoomFrame({ roomId, children }: { roomId: string; children: ReactNode }) {
  const detail = useRoomDetail(roomId);
  const [params] = useSearchParams();
  const loaded = Boolean(detail.data);
  const active = ROOM_PANELS.find((p) => p.id === params.get('panel'));
  const Panel = active?.component;
  const kindBadge = detail.data ? KIND_BADGE[detail.data.kind] : undefined;
  const navigate = useNavigate();
  const desktop = useIsDesktop();
  const covering = !desktop && Boolean(loaded && active && Panel);
  const backRef = useRef<HTMLAnchorElement>(null);
  const tabListRef = useRef<HTMLDivElement>(null);
  const lastPanel = useRef<string | undefined>(undefined);
  // Below `lg` the panel covers the chat: focus moves in, and back to its tab when it closes.
  useEffect(() => {
    if (covering) {
      backRef.current?.focus();
      lastPanel.current = active?.id;
    } else if (lastPanel.current) {
      const id = lastPanel.current;
      lastPanel.current = undefined;
      tabListRef.current?.querySelector<HTMLElement>(`[data-panel="${id}"]`)?.focus();
    }
  }, [covering, active?.id]);
  // The selected tab stays in view in the scrolling tab row (instant, so reduced motion is safe).
  useEffect(() => {
    tabListRef.current
      ?.querySelector<HTMLElement>('[aria-selected="true"]')
      ?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }, [active?.id, loaded]);
  return (
    <RoomIdentity roomId={roomId}>
      <div className="flex h-full flex-col bg-chat">
        {loaded && detail.data && (
          <header className="room-header shrink-0 border-b border-line bg-header px-4 pt-3">
            <div className="flex items-center justify-between gap-3">
              <div className="flex min-w-0 items-center gap-2">
                <span className="room-mark">
                  <Hash aria-hidden size={18} strokeWidth={2} absoluteStrokeWidth />
                </span>
                <h1 className="truncate text-xl font-semibold tracking-tight text-ink-strong">
                  {detail.data.name}
                </h1>
                {kindBadge && <Badge>{kindBadge}</Badge>}
                {detail.data.myAccess === 'ask_only' && <Badge tone="warning">Ask only</Badge>}
                <InfoTip screen="this room" topic="rooms">
                  A room is a multiplayer conversation with a room master agent that coordinates it.
                  Address an agent with @ to get an answer; a message that addresses nobody
                  activates none. The tabs open the room&apos;s tasks, drafts, decisions, releases,
                  members and audit trail.
                </InfoTip>
              </div>
              <PresenceStack roomId={roomId} />
            </div>
            <div
              ref={tabListRef}
              role="tablist"
              data-tour="room-tabs"
              className="-mx-4 mt-2 flex gap-1 overflow-x-auto overscroll-x-contain px-4 pb-px"
            >
              {ROOM_PANELS.map((p) => {
                const on = active?.id === p.id;
                return (
                  <Link
                    key={p.id}
                    role="tab"
                    data-panel={p.id}
                    aria-selected={on}
                    to={on ? '?' : `?panel=${p.id}`}
                    className={tabClass(
                      on,
                      'inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap focus-visible:outline-offset-[-2px]',
                    )}
                  >
                    <p.icon aria-hidden size={16} strokeWidth={on ? 2 : 1.5} absoluteStrokeWidth />
                    {p.title}
                  </Link>
                );
              })}
            </div>
          </header>
        )}
        <div className="relative flex min-h-0 flex-1">
          <div className="min-w-0 flex-1" inert={covering}>
            {children}
          </div>
          {loaded && active && Panel && (
            <aside
              aria-label={active.title}
              onKeyDown={(event) => {
                if (event.key === 'Escape' && covering && !escapeBelongsToOverlay(event.target))
                  void navigate('?');
              }}
              className="room-panel flex flex-col overflow-hidden border-line bg-panel max-lg:absolute max-lg:inset-0 max-lg:z-10 lg:w-96 lg:shrink-0 lg:border-l"
            >
              <div className="flex items-center gap-2 border-b border-line bg-panel-head px-4 py-1.5 text-sm font-semibold text-ink-strong">
                <Link
                  ref={backRef}
                  to="?"
                  aria-label="Back to chat"
                  className="-ml-2 inline-flex size-8 items-center justify-center rounded-control text-ink hover:bg-sunken hover:text-ink-strong lg:hidden"
                >
                  <ArrowLeft aria-hidden size={16} strokeWidth={1.5} absoluteStrokeWidth />
                </Link>
                <span aria-hidden className="flex items-center gap-2">
                  <active.icon size={16} strokeWidth={2} absoluteStrokeWidth />
                  {active.title}
                </span>
                <Link
                  to="?"
                  aria-label="Back to chat"
                  title="Back to chat"
                  className="order-last ml-auto hidden size-8 items-center justify-center rounded-control text-ink-muted hover:bg-sunken lg:inline-flex"
                >
                  <X aria-hidden size={16} absoluteStrokeWidth strokeWidth={1.5} />
                </Link>
                {active.info && (
                  <InfoTip screen={active.info.screen} topic={active.info.topic}>
                    {active.info.text}
                  </InfoTip>
                )}
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
                <Panel roomId={roomId} />
              </div>
            </aside>
          )}
        </div>
      </div>
    </RoomIdentity>
  );
}
