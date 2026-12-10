import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Navigate, Outlet, useNavigate } from 'react-router';
import { useApiClient } from '../api/context.js';
import { useSession } from '../api/queries.js';
import { ApiError } from '../api/client.js';
import { isForge } from '../lib/runtime.js';
import { P0Bar } from '../sends/P0Bar.js';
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

  if (session.isPending) return <p className="p-6 text-sm text-gray-500">Loading…</p>;
  if (session.isError) {
    if (session.error instanceof ApiError && session.error.code === 'unauthenticated') {
      // Forge has no sign-in screen (10 §6): the FIT is the sign-in.
      if (isForge) return <p className="p-6 text-sm text-red-700">Not found or no access</p>;
      return <Navigate to="/login" replace />;
    }
    return <p className="p-6 text-sm text-red-700">Could not reach Koinos. Reload to retry.</p>;
  }

  return (
    <div className="flex h-screen flex-col">
      <header className="flex items-center justify-between border-b border-gray-200 px-4 py-2">
        <span className="font-semibold">{session.data.workspace.name}</span>
        <span className="flex items-center gap-3 text-sm">
          <DemoBadge />
          <PersonaSwitcher />
          <InboxBell />
          <WorkspaceSwitcher />
          {session.data.actor.displayName}
          {!isForge && (
            <button
              type="button"
              className="underline disabled:opacity-50"
              disabled={signOut.isPending}
              onClick={() => signOut.mutate()}
            >
              Sign out
            </button>
          )}
        </span>
      </header>
      <RateLimitNote />
      <AmberBar />
      <P0Bar />
      <div className="flex min-h-0 flex-1">
        <Nav />
        <main className="min-w-0 flex-1">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
