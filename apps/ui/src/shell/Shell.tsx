import { CircleHelp, LogOut, ShieldAlert, WifiOff, type LucideIcon } from 'lucide-react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Navigate, NavLink, Outlet, useNavigate } from 'react-router';
import { useApiClient } from '../api/context.js';
import { useSession } from '../api/queries.js';
import { ApiError } from '../api/client.js';
import { TourProvider } from '../help/index.js';
import { isForge } from '../lib/runtime.js';
import { P0Bar } from '../sends/P0Bar.js';
import { Avatar, Button, EmptyState, Spinner } from '../ui/index.js';
import { AmberBar } from './AmberBar.js';
import { RateLimitNote } from './RateLimitNote.js';
import { DemoBadge } from './DemoBadge.js';
import { InboxBell } from './InboxBell.js';
import { Nav } from './Nav.js';
import { PersonaSwitcher } from './PersonaSwitcher.js';
import { WorkspaceSwitcher } from './WorkspaceSwitcher.js';

/** Signed-in frame (10 §1): workspace name, left nav with Home, sign out. */
export function Shell() {
  const client = useApiClient();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const session = useSession();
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
    <div className="flex h-screen flex-col bg-app">
      <header className="flex h-12 shrink-0 items-center justify-between gap-4 border-b border-line bg-surface px-4">
        <div className="flex min-w-0 items-center gap-3">
          <span className="flex items-center gap-2 text-sm font-semibold tracking-tight text-ink-strong">
            <span aria-hidden className="size-4 rounded-[5px] bg-accent" />
            Koinos
          </span>
          <span aria-hidden className="h-4 w-px bg-line" />
          <span className="truncate text-sm font-medium text-ink-strong">
            {session.data.workspace.name}
          </span>
          <WorkspaceSwitcher />
          <DemoBadge />
        </div>
        <div className="flex shrink-0 items-center gap-2 text-sm">
          <PersonaSwitcher />
          <InboxBell />
          <NavLink
            to="/help"
            aria-label="Help center"
            className="inline-flex size-8 items-center justify-center rounded-control text-ink transition-[background-color,color] duration-100 ease-out hover:bg-sunken hover:text-ink-strong"
          >
            <CircleHelp aria-hidden size={16} strokeWidth={1.5} absoluteStrokeWidth />
          </NavLink>
          <span aria-hidden className="h-4 w-px bg-line" />
          <span className="flex items-center gap-2 text-ink-strong">
            <Avatar name={session.data.actor.displayName} size={24} />
            {session.data.actor.displayName}
          </span>
          {!isForge && (
            <Button
              variant="ghost"
              size="sm"
              disabled={signOut.isPending}
              onClick={() => signOut.mutate()}
            >
              <LogOut aria-hidden size={14} strokeWidth={1.5} absoluteStrokeWidth />
              Sign out
            </Button>
          )}
        </div>
      </header>
      <RateLimitNote />
      <AmberBar />
      <P0Bar />
      <div className="flex min-h-0 flex-1">
        <Nav />
        <main className="min-w-0 flex-1 overflow-y-auto overscroll-contain bg-surface">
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
