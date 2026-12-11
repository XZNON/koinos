import { useSession } from '../api/queries.js';
import { WelcomeCard } from '../help/index.js';
import { HomePanels } from '../home/HomePanels.js';
import { RoomChat } from './Room.js';

/** Home: the actor's Home room chat beside the inbox, tasks, handoffs and places panels. */
export function Home() {
  const session = useSession();
  if (!session.data) return null;
  return (
    <div className="flex h-full">
      <div className="flex min-w-0 flex-1 flex-col">
        <WelcomeCard />
        <div className="min-h-0 flex-1">
          <RoomChat key={session.data.homeRoomId} roomId={session.data.homeRoomId} />
        </div>
      </div>
      <HomePanels />
    </div>
  );
}
