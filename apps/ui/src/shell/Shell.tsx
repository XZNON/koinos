import { CircleHelp, LogOut, Menu, ShieldAlert, WifiOff, type LucideIcon } from 'lucide-react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { Navigate, NavLink, Outlet, useLocation, useNavigate } from 'react-router';
import { useApiClient } from '../api/context.js';
import { useSession } from '../api/queries.js';
import { ApiError } from '../api/client.js';
import { TourProvider } from '../help/index.js';
import { isForge } from '../lib/runtime.js';
import { P0Bar } from '../sends/P0Bar.js';
import { ThemeToggle } from '../theme/index.js';
import { Avatar, Button, EmptyState, IconButton, Spinner, Wordmark } from '../ui/index.js';
import { AmberBar } from './AmberBar.js';
import { RateLimitNote } from './RateLimitNote.js';
import { DemoBadge } from './DemoBadge.js';
import { InboxBell } from './InboxBell.js';
import { Jump } from './Jump.js';
import { Nav } from './Nav.js';
import { PersonaSwitcher } from './PersonaSwitcher.js';
import { useIsDesktop } from './useIsDesktop.js';
import { WorkspaceSwitcher } from './WorkspaceSwitcher.js';

/** Signed-in frame (10 §1): workspace name, left nav with Home, sign out. */
export function Shell() {
  const client = useApiClient();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const session = useSession();
  const desktop = useIsDesktop();
  const [menuOpen, setMenuOpen] = useState(false);
  const menuButton = useRef<HTMLButtonElement>(null);
  const navRef = useRef<HTMLElement>(null);
  const { pathname, search } = useLocation();
  const drawerOpen = menuOpen && !desktop;
  const closeMenu = () => setMenuOpen(false);
  // Navigating, or growing past `lg`, closes the drawer.
  useEffect(() => {
    setMenuOpen(false);
  }, [pathname, search, desktop]);
  // Focus moves into the drawer on open and back to the menu button on close; Escape closes it.
  const wasOpen = useRef(false);
  useEffect(() => {
    if (drawerOpen) {
      navRef.current?.querySelector<HTMLElement>('button, a')?.focus();
      const onKey = (event: KeyboardEvent) => {
        if (event.key === 'Escape') setMenuOpen(false);
      };
      document.addEventListener('keydown', onKey);
      wasOpen.current = true;
      return () => document.removeEventListener('keydown', onKey);
    }
    if (wasOpen.current) {
      wasOpen.current = false;
      menuButton.current?.focus();
    }
    return undefined;
  }, [drawerOpen]);
  const signOut = useMutation({
    mutationFn: () => client.signOut(),
    onSuccess: () => {
      queryClient.clear();
      void navigate('/login', { replace: true });
    },
  });

  if (session.isPending) {
    return (
      <div className="flex h-screen items-center justify-center gap-2 text-sm text-ink-muted">
        <Spinner />
        <p>Loading…</p>
      </div>
    );
  }
  if (session.isError) {
    if (session.error instanceof ApiError && session.error.code === 'unauthenticated') {
      // Forge has no sign-in screen (10 §6): the FIT is the sign-in.
      if (isForge) return <Failure icon={ShieldAlert} text="Not found or no access" />;
      return <Navigate to="/login" replace />;
    }
    return <Failure icon={WifiOff} text="Could not reach Koinos. Reload to retry." />;
  }

  return (
    <div className="flex h-dvh flex-col bg-app">
      <header
        inert={drawerOpen}
        className="workspace-header flex shrink-0 items-center justify-between border-b border-line bg-header"
      >
        <div className="workspace-name flex min-w-0 items-center gap-2 sm:gap-3">
          <IconButton
            ref={menuButton}
            label="Open menu"
            className="lg:hidden"
            aria-expanded={drawerOpen}
            onClick={() => setMenuOpen(true)}
          >
            <Menu aria-hidden size={16} strokeWidth={1.5} absoluteStrokeWidth />
          </IconButton>
          <Wordmark size={27} className="shrink-0 text-[22px]" wordClassName="max-sm:sr-only" />
          <span aria-hidden className="mx-1 h-5 w-px shrink-0 bg-line max-sm:hidden" />
          <span className="truncate text-sm font-medium text-ink-strong">
            {session.data.workspace.name}
          </span>
          <WorkspaceSwitcher />
          <DemoBadge />
        </div>
        <Jump disabled={drawerOpen} />
        <div className="workspace-tools flex items-center gap-1 text-sm sm:gap-2">
          <PersonaSwitcher />
          <InboxBell />
          <ThemeToggle />
          <NavLink
            to="/help"
            aria-label="Help center"
            className="inline-flex size-8 items-center justify-center rounded-control text-ink transition-[background-color,color] duration-100 ease-out hover:bg-sunken hover:text-ink-strong"
          >
            <CircleHelp aria-hidden size={16} strokeWidth={1.5} absoluteStrokeWidth />
          </NavLink>
          <span aria-hidden className="h-4 w-px bg-line max-sm:hidden" />
          <span className="flex items-center gap-2 text-ink-strong">
            <Avatar name={session.data.actor.displayName} id={session.data.actor.id} size={30} />
            <span className="max-w-32 truncate font-medium max-lg:sr-only">
              {session.data.actor.displayName}
            </span>
          </span>
          {!isForge && (
            <Button
              variant="ghost"
              size="sm"
              title="Sign out"
              className="size-8 px-0"
              disabled={signOut.isPending}
              onClick={() => signOut.mutate()}
            >
              <LogOut aria-hidden size={14} strokeWidth={1.5} absoluteStrokeWidth />
              <span className="sr-only">Sign out</span>
            </Button>
          )}
        </div>
      </header>
      <div inert={drawerOpen} className="contents">
        <RateLimitNote />
        <AmberBar />
        <P0Bar />
      </div>
      <div className="relative flex min-h-0 flex-1">
        <Nav closed={!desktop && !drawerOpen} onClose={closeMenu} navRef={navRef} />
        {drawerOpen && (
          <div
            aria-hidden
            data-testid="nav-backdrop"
            onClick={closeMenu}
            className="fixed inset-0 z-30 bg-scrim lg:hidden"
          />
        )}
        <main
          inert={drawerOpen}
          className="min-w-0 flex-1 overflow-y-auto overscroll-contain bg-app"
        >
          <TourProvider>
            <Outlet />
          </TourProvider>
        </main>
      </div>
    </div>
  );
}

function Failure({ icon, text }: { icon: LucideIcon; text: string }) {
  return (
    <div className="flex h-screen items-center justify-center">
      <EmptyState icon={icon} title={text} />
    </div>
  );
}
