import { useSession } from '../api/queries.js';
import { RoomChat } from './Room.js';

/** Home: the actor's Home room chat. Inbox, tasks and places arrive with later slices. */
export function Home() {
  const session = useSession();
  if (!session.data) return null;
  return <RoomChat key={session.data.homeRoomId} roomId={session.data.homeRoomId} />;
}
