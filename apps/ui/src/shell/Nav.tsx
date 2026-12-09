import { NavLink } from 'react-router';
import { useHome } from '../api/places.js';
import { useSession } from '../api/queries.js';

const link = ({ isActive }: { isActive: boolean }) => (isActive ? 'font-semibold' : '');

/**
 * Left navigation (10 §1): Home, Inbox, each House with its accessible rooms (ask-only rooms are
 * shown and marked, ruling 10), Admin for admins. The rooms come from `GET /home`, so a room a
 * full-grant member can reach appears within one poll of its creation.
 */
export function Nav() {
  const session = useSession();
  const home = useHome();
  return (
    <nav
      aria-label="Main"
      className="flex w-52 flex-col gap-1 border-r border-gray-200 p-3 text-sm"
    >
      <NavLink to="/home" className={link}>
        Home
      </NavLink>
      <NavLink to="/inbox" className={link}>
        Inbox
      </NavLink>
      {home.data?.houses.map(({ house, rooms }) => (
        <div key={house.id} className="mt-2" data-testid="nav-house">
          <NavLink to={`/houses/${house.id}`} className={link}>
            {house.name}
          </NavLink>
          <ul className="ml-3 mt-1 flex flex-col gap-0.5">
            {rooms.map((room) => (
              <li key={room.id}>
                {room.access === 'direct' ? (
                  <NavLink to={`/rooms/${room.id}`} className={link}>
                    {room.kind === 'private' ? 'Private · ' : ''}
                    {room.name}
                  </NavLink>
                ) : (
                  <span className="text-gray-500">
                    {room.name} <span className="text-xs">(ask only)</span>
                  </span>
                )}
              </li>
            ))}
          </ul>
        </div>
      ))}
      <NavLink to="/settings" className={(s) => `mt-2 ${link(s)}`}>
        Settings
      </NavLink>
      {session.data?.isAdmin && (
        <NavLink to="/admin" className={(s) => `mt-2 ${link(s)}`}>
          Admin
        </NavLink>
      )}
    </nav>
  );
}
