import { Building2, CircleHelp, Hash, House, Inbox, Lock, Settings, Shield } from 'lucide-react';
import type { ReactNode } from 'react';
import { NavLink } from 'react-router';
import { useHome } from '../api/places.js';
import { useSession } from '../api/queries.js';
import { cx } from '../ui/index.js';

const ITEM =
  'flex min-w-0 items-center gap-2 rounded-control px-2 py-1.5 text-sm transition-[background-color,color] duration-100 ease-out';

/** Active item is an accent-tinted pill. Nav changes are instant: no animation beyond the hover tint. */
const link = ({ isActive }: { isActive: boolean }) =>
  cx(
    ITEM,
    isActive
      ? 'bg-accent-soft font-medium text-accent-ink'
      : 'text-ink hover:bg-line/60 hover:text-ink-strong',
  );

function Icon({ children }: { children: ReactNode }) {
  return <span className="flex size-4 shrink-0 items-center justify-center">{children}</span>;
}

const ICON = {
  size: 16,
  strokeWidth: 1.5,
  absoluteStrokeWidth: true,
  'aria-hidden': true,
} as const;

/**
 * Left navigation (10 §1): Home, Inbox, each House with its accessible rooms (ask-only rooms are
 * shown and marked, ruling 10), Admin for admins. The rooms come from `GET /home`, so a room a
 * full-grant member can reach appears within one poll of its creation.
 */
export function Nav() {
  const session = useSession();
  const home = useHome();
  const houses = home.data?.houses ?? [];
  return (
    <nav
      aria-label="Main"
      className="flex w-56 shrink-0 flex-col gap-0.5 overflow-y-auto overscroll-contain bg-sunken p-3 text-sm"
    >
      <NavLink to="/home" className={link} data-tour="nav-home">
        <Icon>
          <House {...ICON} />
        </Icon>
        Home
      </NavLink>
      <NavLink to="/inbox" className={link} data-tour="inbox">
        <Icon>
          <Inbox {...ICON} />
        </Icon>
        Inbox
      </NavLink>
      {houses.length > 0 && (
        <p className="mt-4 mb-1 px-2 text-xs font-medium tracking-wide text-ink-muted uppercase">
          Houses
        </p>
      )}
      {houses.map(({ house, rooms }, index) => (
        <div
          key={house.id}
          className="mb-1.5 flex flex-col gap-0.5"
          data-testid="nav-house"
          data-tour={index === 0 ? 'nav-houses' : undefined}
        >
          <NavLink to={`/houses/${house.id}`} className={link}>
            <Icon>
              <Building2 {...ICON} />
            </Icon>
            <span className="truncate">{house.name}</span>
          </NavLink>
          <ul className="ml-4 flex flex-col gap-0.5 border-l border-line pl-1.5">
            {rooms.map((room) => (
              <li key={room.id}>
                {room.access === 'direct' ? (
                  <NavLink to={`/rooms/${room.id}`} className={link}>
                    <Icon>{room.kind === 'private' ? <Lock {...ICON} /> : <Hash {...ICON} />}</Icon>
                    <span className="truncate">
                      {room.kind === 'private' ? 'Private · ' : ''}
                      {room.name}
                    </span>
                  </NavLink>
                ) : (
                  <span className={cx(ITEM, 'cursor-default text-ink-muted')}>
                    <Icon>
                      <Lock {...ICON} />
                    </Icon>
                    <span className="truncate">
                      {room.name} <span className="text-xs">(ask only)</span>
                    </span>
                  </span>
                )}
              </li>
            ))}
          </ul>
        </div>
      ))}
      <div className="mt-auto flex flex-col gap-0.5 border-t border-line pt-3">
        <NavLink to="/help" className={link} data-tour="help">
          <Icon>
            <CircleHelp {...ICON} />
          </Icon>
          Help
        </NavLink>
        <NavLink to="/settings" className={link}>
          <Icon>
            <Settings {...ICON} />
          </Icon>
          Settings
        </NavLink>
        {session.data?.isAdmin && (
          <NavLink to="/admin" className={link}>
            <Icon>
              <Shield {...ICON} />
            </Icon>
            Admin
          </NavLink>
        )}
      </div>
    </nav>
  );
}
