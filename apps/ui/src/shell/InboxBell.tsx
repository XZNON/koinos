import { Bell } from 'lucide-react';
import { Link } from 'react-router';
import { useNotifications } from '../api/places.js';
import { bellView } from '../inbox/sort.js';
import { Badge } from '../ui/index.js';

/** Header bell: unread count and a red P0 count (10 §1). Polls with the notifications query. */
export function InboxBell() {
  const notifications = useNotifications();
  const view = bellView(notifications.data?.unread ?? 0, notifications.data?.p0 ?? 0);
  return (
    <Link
      to="/inbox"
      aria-label="Inbox"
      title="Inbox"
      className="flex h-8 items-center gap-1.5 rounded-control px-2 max-md:px-1.5 text-sm text-ink transition-[background-color,color] duration-150 ease-out hover:bg-sunken hover:text-ink-strong"
    >
      <Bell aria-hidden size={16} strokeWidth={1.5} absoluteStrokeWidth />
      <span aria-hidden className="sr-only">
        Inbox
      </span>
      {view.label && (
        <Badge tone="neutral" data-testid="bell-unread" className="px-1.5 py-0">
          {view.label}
        </Badge>
      )}
      {view.hasP0 && (
        <Badge tone="p0" data-testid="bell-p0" className="inbox-priority px-1.5 py-0">
          P0 {view.p0Label}
        </Badge>
      )}
    </Link>
  );
}
