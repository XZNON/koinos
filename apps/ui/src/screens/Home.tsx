import { PanelRight } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useLocation } from 'react-router';
import { useSession } from '../api/queries.js';
import { useIsDesktop } from '../shell/useIsDesktop.js';
import { HomePanels } from '../home/HomePanels.js';
import { Button, cx } from '../ui/index.js';
import { RoomIdentity } from '../identity/index.js';
import { RoomChat } from './Room.js';

/**
 * Home: the actor's Home room chat beside the inbox, tasks, handoffs and places panels. From `lg`
 * the panels are a right column; below it a toggle swaps between the chat and the panels, so the
 * chat keeps the whole width.
 */
export function Home() {
  const session = useSession();
  const desktop = useIsDesktop();
  const { hash, key } = useLocation();
  // `/home#my-tasks` starts with the panels open below `lg`, where My tasks lives.
  const [showPanels, setShowPanels] = useState(hash === '#my-tasks');
  const [focus, setFocus] = useState(false);
  useEffect(() => {
    if (hash === '#my-tasks') {
      setShowPanels(true);
      setFocus(false);
    }
  }, [hash, key]);
  if (!session.data) return null;
  return (
    <div className="flex h-full flex-col lg:flex-row">
      {showPanels && (
        <div className="flex shrink-0 items-center justify-end border-b border-line bg-header px-3 py-2 lg:hidden">
          <Button
            variant="secondary"
            size="sm"
            aria-pressed={showPanels}
            onClick={() => setShowPanels((on) => !on)}
          >
            <PanelRight aria-hidden size={14} absoluteStrokeWidth />
            Show chat
          </Button>
        </div>
      )}
      <div
        className={cx(
          'min-h-0 min-w-0 flex-1 flex-col bg-chat',
          showPanels ? 'hidden lg:flex' : 'flex',
        )}
      >
        <div className="min-h-0 flex-1">
          <RoomIdentity roomId={session.data.homeRoomId}>
            <RoomChat
              key={session.data.homeRoomId}
              roomId={session.data.homeRoomId}
              focus={desktop && focus}
              toggleFocus={() => (desktop ? setFocus((v) => !v) : setShowPanels(true))}
            />
          </RoomIdentity>
        </div>
      </div>
      <HomePanels className={cx(showPanels ? 'flex' : 'hidden lg:flex', focus && 'focus-hidden')} />
    </div>
  );
}
