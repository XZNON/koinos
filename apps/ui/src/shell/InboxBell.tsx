import { Link } from 'react-router';
import { useNotifications } from '../api/places.js';
import { bellView } from '../inbox/sort.js';

/** Header bell: unread count and a red P0 count (10 §1). Polls with the notifications query. */
export function InboxBell() {
  const notifications = useNotifications();
  const view = bellView(notifications.data?.unread ?? 0, notifications.data?.p0 ?? 0);
  return (
    <Link to="/inbox" aria-label="Inbox" className="flex items-center gap-1 text-sm">
      <span aria-hidden>Inbox</span>
      {view.label && (
        <span data-testid="bell-unread" className="rounded bg-gray-200 px-1.5 text-xs">
          {view.label}
        </span>
      )}
      {view.hasP0 && (
        <span data-testid="bell-p0" className="rounded bg-red-600 px-1.5 text-xs text-white">
          P0 {view.p0Label}
        </span>
      )}
    </Link>
  );
}
