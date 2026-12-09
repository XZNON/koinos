import type { ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useRoomDetail, useRoomPresence } from '../api/places.js';
import { attribute } from '../lib/attribution.js';
import { ROOM_PANELS } from './panels/index.js';

/** Who is in the room right now (10 §5): a heartbeat every 15 s, read with the 2 s poll. */
function PresenceStrip({ roomId }: { roomId: string }) {
  const present = useRoomPresence(roomId);
  if (!present.data || present.data.length === 0) return null;
  return (
    <p data-testid="presence" className="border-b border-gray-200 px-4 py-1 text-xs text-gray-600">
      Here now: {present.data.map((p) => attribute(p).name).join(', ')}
    </p>
  );
}

/**
 * Panel tabs, presence and the selected side panel around a room's chat (10 §2). Nothing renders
 * around the chat until the room has loaded once, so a room the viewer cannot read shows only
 * "Not found or no access" (10 §1). After access is lost the frame stays, with the chat's notice.
 */
export function RoomFrame({ roomId, children }: { roomId: string; children: ReactNode }) {
  const detail = useRoomDetail(roomId);
  const [params] = useSearchParams();
  const loaded = Boolean(detail.data);
  const active = ROOM_PANELS.find((p) => p.id === params.get('panel'));
  const Panel = active?.component;
  return (
    <div className="flex h-full flex-col">
      {loaded && <PresenceStrip roomId={roomId} />}
      {loaded && (
        <div role="tablist" className="flex gap-3 border-b border-gray-200 px-4 py-1 text-sm">
          {ROOM_PANELS.map((p) => (
            <Link
              key={p.id}
              role="tab"
              aria-selected={active?.id === p.id}
              to={active?.id === p.id ? '?' : `?panel=${p.id}`}
              className={active?.id === p.id ? 'font-semibold' : ''}
            >
              {p.title}
            </Link>
          ))}
        </div>
      )}
      <div className="flex min-h-0 flex-1">
        <div className="min-w-0 flex-1">{children}</div>
        {loaded && active && Panel && (
          <aside
            aria-label={active.title}
            className="w-96 shrink-0 overflow-y-auto border-l border-gray-200"
          >
            <Panel roomId={roomId} />
          </aside>
        )}
      </div>
    </div>
  );
}
