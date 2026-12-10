import { useNavigate } from 'react-router';
import { isNotFound } from '../api/client.js';
import { useNotifications, useOpenNotification } from '../api/places.js';
import { notificationLine, sortNotifications } from '../inbox/sort.js';

/** Inbox (10 §2): priority then time; subject kind and room name only, never content (INV-26). */
export function Inbox() {
  const notifications = useNotifications();
  const open = useOpenNotification();
  const navigate = useNavigate();

  if (notifications.isPending) return <p className="p-6 text-sm text-gray-500">Loading…</p>;
  if (notifications.isError)
    return <p className="p-6 text-sm text-red-700">Could not load the inbox. Reload to retry.</p>;
  const items = sortNotifications(notifications.data.items);

  return (
    <section className="p-4">
      <h1 className="mb-3 text-lg font-semibold">Inbox</h1>
      {open.isError && (
        <p role="alert" className="mb-2 text-sm text-red-700">
          {isNotFound(open.error) ? 'Not found or no access' : 'Could not open this item.'}
        </p>
      )}
      {items.length === 0 ? (
        <p className="text-sm text-gray-600">Nothing needs you right now.</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {items.map((n) => (
            <li
              key={n.id}
              data-testid="inbox-item"
              data-priority={n.priority}
              className="flex items-center justify-between rounded border border-gray-200 p-2 text-sm"
            >
              <span>
                <span
                  className={`mr-2 rounded px-1.5 text-xs ${n.priority === 0 ? 'bg-red-600 text-white' : 'bg-gray-200'}`}
                >
                  P{n.priority}
                </span>
                {notificationLine(n)}
                {n.state === 'created' && <span className="ml-2 text-xs font-medium">New</span>}
              </span>
              <button
                type="button"
                className="underline disabled:opacity-50"
                disabled={open.isPending}
                onClick={() =>
                  open.mutate(n.id, {
                    onSuccess: (result) => {
                      const roomId = result.subject.roomId;
                      if (roomId)
                        void navigate(
                          `/rooms/${roomId}${result.subject.kind === 'publication' ? '?panel=releases' : ''}`,
                        );
                    },
                  })
                }
              >
                Open
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
