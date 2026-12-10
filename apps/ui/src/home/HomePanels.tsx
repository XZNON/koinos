import { useEffect } from 'react';
import { Link, useLocation } from 'react-router';
import { useHome } from '../api/places.js';
import { notificationLine, sortNotifications } from '../inbox/sort.js';
import { attribute } from '../lib/attribution.js';
import { statusLabel } from '../tasks/task-view.js';

/** Home side panels (10 §2): inbox top 5, my tasks, open handoff offers, places. */
export function HomePanels() {
  const home = useHome();
  const { hash } = useLocation();
  const loaded = home.isSuccess;
  // `/home#my-tasks` (ruling 17) lands on the My tasks list once Home has loaded.
  useEffect(() => {
    if (loaded && hash === '#my-tasks') document.getElementById('my-tasks')?.scrollIntoView?.();
  }, [loaded, hash]);
  if (home.isPending) return <p className="p-3 text-sm text-gray-500">Loading…</p>;
  if (home.isError) return <p className="p-3 text-sm text-red-700">Could not load Home.</p>;
  const data = home.data;
  const inbox = sortNotifications(data.inbox);

  return (
    <aside
      aria-label="Home panels"
      className="flex w-80 shrink-0 flex-col gap-5 overflow-y-auto border-l border-gray-200 p-3 text-sm"
    >
      <section aria-label="Inbox">
        <h2 className="mb-1 font-medium">
          <Link to="/inbox" className="underline">
            Inbox
          </Link>
        </h2>
        {inbox.length === 0 ? (
          <p className="text-gray-600">Nothing needs you right now.</p>
        ) : (
          <ul className="flex flex-col gap-1">
            {inbox.map((n) => (
              <li key={n.id} data-testid="home-inbox-item" data-priority={n.priority}>
                <span
                  className={`mr-1 rounded px-1 text-xs ${n.priority === 0 ? 'bg-red-600 text-white' : 'bg-gray-200'}`}
                >
                  P{n.priority}
                </span>
                {notificationLine(n)}
              </li>
            ))}
          </ul>
        )}
      </section>
      <section id="my-tasks" aria-label="My tasks">
        <h2 className="mb-1 font-medium">My tasks</h2>
        {data.myTasks.length === 0 ? (
          <p className="text-gray-600">No tasks for you.</p>
        ) : (
          <ul className="flex flex-col gap-1">
            {data.myTasks.map((t) => (
              <li key={t.id} data-testid="my-task">
                <Link to={`/tasks/${t.id}`} className="underline">
                  {t.title}
                </Link>{' '}
                <span className="text-xs text-gray-600">
                  {statusLabel(t.status, null)} ·{' '}
                  {t.assignee ? attribute(t.assignee).name : 'unassigned'}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section aria-label="Open handoffs">
        <h2 className="mb-1 font-medium">Open handoff offers</h2>
        {data.openHandoffs.length === 0 ? (
          <p className="text-gray-600">No offers waiting.</p>
        ) : (
          <ul>
            {data.openHandoffs.map((h) => (
              <li key={h.id}>
                <Link className="underline" to={`/handoffs/${h.id}`}>
                  {h.kind === 'lease' ? 'Control lease' : 'Transfer'} · {h.target.name} ·{' '}
                  {h.viewerCan.accept ? `from ${h.from.displayName}` : `to ${h.to.displayName}`}
                </Link>{' '}
                · {h.state}
              </li>
            ))}
          </ul>
        )}
      </section>
      <section aria-label="Places">
        <h2 className="mb-1 font-medium">Places</h2>
        {data.houses.length === 0 ? (
          <p className="text-gray-600">No rooms yet. An admin can invite you to a House.</p>
        ) : (
          data.houses.map(({ house, rooms }) => (
            <div key={house.id} className="mb-2">
              <Link to={`/houses/${house.id}`} className="underline">
                {house.name}
              </Link>
              <ul className="ml-3">
                {rooms.map((r) => (
                  <li key={r.id}>
                    {r.access === 'direct' ? (
                      <Link to={`/rooms/${r.id}`} className="underline">
                        {r.name}
                      </Link>
                    ) : (
                      <span className="text-gray-500">{r.name} (ask only)</span>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          ))
        )}
      </section>
    </aside>
  );
}
