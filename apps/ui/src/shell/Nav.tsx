import { Building2, CircleHelp, Hash, House, Inbox, Lock, Settings, Shield, X } from 'lucide-react';
import type { ReactNode, Ref } from 'react';
import { NavLink } from 'react-router';
import { useHome } from '../api/places.js';
import { useSession } from '../api/queries.js';
import { Scenery } from '../ui/Landscape.js';
import { IconButton, cx } from '../ui/index.js';

const ITEM =
  'nav-item flex min-w-0 items-center gap-3 rounded-control px-3 py-2.5 text-sm transition-[background-color,color] duration-100 ease-out';

/** Active item uses the accent. Nav changes are instant: no animation beyond the hover tint. */
const link = ({ isActive }: { isActive: boolean }) =>
  cx(
    ITEM,
    isActive
      ? 'bg-accent-soft font-semibold text-accent-ink'
      : 'text-ink hover:bg-line hover:text-ink-strong',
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
export function Nav({
  closed = false,
  onClose,
  navRef,
}: {
  /** Below `lg` the nav is a drawer; closed it is hidden and not focusable. */
  closed?: boolean;
  onClose?: () => void;
  navRef?: Ref<HTMLElement>;
}) {
  const session = useSession();
  const home = useHome();
  const houses = home.data?.houses ?? [];
  return (
    <nav
      ref={navRef}
      aria-label="Main"
      inert={closed}
      data-state={closed ? 'closed' : 'open'}
      // A tap on any link, the current page's own included, closes the drawer.
      onClick={(event) => {
        if ((event.target as Element).closest('a')) onClose?.();
      }}
      className={cx(
        'workspace-nav flex w-60 shrink-0 flex-col gap-1 overflow-y-auto overscroll-contain border-r border-line bg-sidebar px-3 py-5 text-sm',
        // Drawer below lg: slides from the left on --ease-drawer (opacity only under reduced motion).
        'max-lg:fixed max-lg:inset-y-0 max-lg:left-0 max-lg:z-40 max-lg:w-72 max-lg:max-w-[85vw] max-lg:shadow-raised',
        'max-lg:duration-200 max-lg:ease-out motion-safe:max-lg:duration-300 motion-safe:max-lg:ease-drawer',
        // Opening shows at once (visibility is left out of the transition so focus can move in);
        // closing keeps it visible until the slide ends.
        closed
          ? 'max-lg:invisible max-lg:-translate-x-full max-lg:opacity-0 max-lg:transition-[opacity,visibility] motion-safe:max-lg:transition-[translate,opacity,visibility]'
          : 'max-lg:transition-[opacity] motion-safe:max-lg:transition-[translate,opacity]',
      )}
    >
      <div className="mb-2 flex items-center justify-between lg:hidden">
        <span className="px-2 text-xs font-medium tracking-wide text-ink-muted uppercase">
          Menu
        </span>
        <IconButton label="Close menu" size="sm" onClick={onClose}>
          <X aria-hidden size={16} strokeWidth={1.5} absoluteStrokeWidth />
        </IconButton>
      </div>
      <p className="eyebrow mb-1 px-3 max-lg:hidden">Workspace</p>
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
      {houses.length > 0 && <p className="eyebrow mt-5 px-3">Houses</p>}
      {houses.map(({ house, rooms }, index) => (
        <div
          key={house.id}
          className="mb-1.5 flex flex-col gap-0.5"
          data-testid="nav-house"
          data-tour={index === 0 ? 'nav-houses' : undefined}
        >
          <NavLink to={`/houses/${house.id}`} className={link}>
            <Icon>
              <span className="house-icon">
                <Building2 {...ICON} />
              </span>
            </Icon>
            <span className="truncate font-semibold">{house.name}</span>
          </NavLink>
          <ul className="ml-5 flex flex-col gap-0.5 border-l border-edge pl-2">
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
      <div className="mt-auto">
        <Scenery />
      </div>
      <div className="flex flex-col gap-0.5 border-t border-line pt-3">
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
