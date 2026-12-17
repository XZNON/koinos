import { ArrowUpRight, Bell, LayoutGrid, Building2, Handshake, ListChecks } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { useEffect } from 'react';
import { Link, useLocation } from 'react-router';
import { useHome } from '../api/places.js';
import { notificationLine, sortNotifications } from '../inbox/sort.js';
import { attribute } from '../lib/attribution.js';
import { statusLabel } from '../tasks/task-view.js';
import { Badge, Card, SectionHeader, cx } from '../ui/index.js';

const LINK = 'font-medium text-ink-strong hover:text-accent-ink hover:underline';

/** One section card of the Home column: a header with an icon, then its rows or its empty line. */
function HomeCard({
  id,
  label,
  icon: Icon,
  title,
  children,
}: {
  id?: string;
  label: string;
  icon: LucideIcon;
  title: ReactNode;
  children: ReactNode;
}) {
  return (
    <Card {...(id ? { id } : {})} aria-label={label} role="region" className="overview-card p-4">
      <SectionHeader
        className="mb-2"
        title={
          <span className="flex items-center gap-1.5">
            <Icon
              aria-hidden
              size={16}
              strokeWidth={2}
              absoluteStrokeWidth
              className="overview-icon"
            />
            {title}
          </span>
        }
      />
      {children}
    </Card>
  );
}

function Empty({ children }: { children: ReactNode }) {
  return <p className="text-[13px] leading-5 text-ink-muted">{children}</p>;
}

/** Home side panels (10 §2): inbox top 5, my tasks, open handoff offers, places. */
export function HomePanels({ className }: { className?: string }) {
  const home = useHome();
  const { hash } = useLocation();
  const loaded = home.isSuccess;
  // `/home#my-tasks` (ruling 17) lands on the My tasks list once Home has loaded.
  useEffect(() => {
    if (loaded && hash === '#my-tasks') document.getElementById('my-tasks')?.scrollIntoView?.();
  }, [loaded, hash]);
  if (home.isPending) return <p className="p-3 text-sm text-ink-muted">Loading…</p>;
  if (home.isError) return <p className="p-3 text-sm text-danger-ink">Could not load Home.</p>;
  const data = home.data;
  const inbox = sortNotifications(data.inbox);

  return (
    <aside
      aria-label="Home panels"
      className={cx(
        'overview min-h-0 flex-1 flex-col gap-3 overflow-y-auto overscroll-contain bg-rail p-4 text-sm lg:w-80 lg:flex-none lg:shrink-0 lg:border-l lg:border-line',
        className,
      )}
    >
      <div className="eyebrow flex items-center gap-2 py-1">
        <LayoutGrid size={14} aria-hidden absoluteStrokeWidth strokeWidth={1.5} />
        Overview
      </div>
      <HomeCard
        label="Inbox"
        icon={Bell}
        title={
          <Link to="/inbox" className={cx(LINK, 'inline-flex items-center gap-1.5')}>
            Inbox <ArrowUpRight aria-hidden size={13} />
          </Link>
        }
      >
        {inbox.length === 0 ? (
          <Empty>Nothing needs you right now.</Empty>
        ) : (
          <ul className="flex flex-col gap-1.5">
            {inbox.map((n) => (
              <li
                key={n.id}
                data-testid="home-inbox-item"
                data-priority={n.priority}
                className="flex items-start gap-2"
              >
                <Badge tone={n.priority === 0 ? 'p0' : 'neutral'} className="mt-0.5 shrink-0">
                  P{n.priority}
                </Badge>
                <span className="min-w-0 text-ink">{notificationLine(n)}</span>
              </li>
            ))}
          </ul>
        )}
      </HomeCard>
      <HomeCard id="my-tasks" label="My tasks" icon={ListChecks} title="My tasks">
        {data.myTasks.length === 0 ? (
          <Empty>No tasks for you.</Empty>
        ) : (
          <ul className="flex flex-col gap-2">
            {data.myTasks.map((t) => (
              <li key={t.id} data-testid="my-task">
                <Link to={`/tasks/${t.id}`} className={LINK}>
                  {t.title}
                </Link>{' '}
                <span className="block text-xs text-ink-muted">
                  {statusLabel(t.status, null)}
                  {t.assignee ? ` · ${attribute(t.assignee).name}` : ''}
                </span>
              </li>
            ))}
          </ul>
        )}
      </HomeCard>
      <HomeCard label="Open handoffs" icon={Handshake} title="Open handoff offers">
        {data.openHandoffs.length === 0 ? (
          <Empty>No offers waiting.</Empty>
        ) : (
          <ul className="flex flex-col gap-2">
            {data.openHandoffs.map((h) => (
              <li key={h.id} className="flex items-start justify-between gap-2">
                <Link className={LINK} to={`/handoffs/${h.id}`}>
                  {h.kind === 'lease' ? 'Control lease' : 'Transfer'} · {h.target.name} ·{' '}
                  {h.viewerCan.accept ? `from ${h.from.displayName}` : `to ${h.to.displayName}`}
                </Link>
                <Badge tone="info" className="shrink-0">
                  {h.state}
                </Badge>
              </li>
            ))}
          </ul>
        )}
      </HomeCard>
      <HomeCard label="Places" icon={Building2} title="Places">
        {data.houses.length === 0 ? (
          <Empty>No rooms yet. An admin can invite you to a House.</Empty>
        ) : (
          <div className="flex flex-col gap-3">
            {data.houses.map(({ house, rooms }) => (
              <div key={house.id}>
                <Link to={`/houses/${house.id}`} className={LINK}>
                  {house.name}
                </Link>
                <ul className="mt-1 ml-1 flex flex-col gap-0.5 border-l border-line pl-3">
                  {rooms.map((r) => (
                    <li key={r.id}>
                      {r.access === 'direct' ? (
                        <Link
                          to={`/rooms/${r.id}`}
                          className="inline-flex items-center gap-1 text-ink hover:text-ink-strong hover:underline"
                        >
                          {r.name}
                          <ArrowUpRight
                            aria-hidden
                            size={12}
                            strokeWidth={1.5}
                            absoluteStrokeWidth
                          />
                        </Link>
                      ) : (
                        <span className="text-ink-muted">{r.name} (ask only)</span>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        )}
      </HomeCard>
    </aside>
  );
}
