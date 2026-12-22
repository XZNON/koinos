import { Inbox as InboxIcon } from 'lucide-react';
import { useNavigate } from 'react-router';
import { isNotFound } from '../api/client.js';
import { useNotifications, useOpenNotification } from '../api/places.js';
import { relativeTime } from '../inbox/relative-time.js';
import { notificationLine, sortNotifications } from '../inbox/sort.js';
import { SubjectIcon } from '../inbox/SubjectIcon.js';
import { InfoTip } from '../help/index.js';
import { Badge, Button, Card, EmptyState, type Tone } from '../ui/index.js';

const PRIORITY_TONE: Record<number, Tone> = { 0: 'p0', 1: 'accent', 2: 'info' };

/** Where a subject opens inside its room. */
const PANEL_OF: Partial<Record<string, string>> = {
  publication: '?panel=releases',
  space_proposal: '?panel=spaces',
};

/** Inbox (10 §2): priority then time; subject kind and room name only, never content (INV-26). */
export function Inbox() {
  const notifications = useNotifications();
  const open = useOpenNotification();
  const navigate = useNavigate();

  if (notifications.isPending) return <p className="p-6 text-sm text-ink-muted">Loading…</p>;
  if (notifications.isError)
    return (
      <p className="p-6 text-sm text-danger-ink">Could not load the inbox. Reload to retry.</p>
    );
  const items = sortNotifications(notifications.data.items);
  const now = new Date();

  return (
    <section className="workspace-page mx-auto flex w-full max-w-4xl flex-col gap-3 p-6">
      <div className="flex items-center gap-2">
        <h1 className="page-title text-ink-strong">Inbox</h1>
        <InfoTip screen="notifications" topic="inbox">
          The inbox holds durable notifications with priorities P0 to P3, ordered by priority and
          then time; P0 stays pinned. An item shows only the kind of subject and the room name, and
          your access is checked again when you follow it.
        </InfoTip>
      </div>
      {open.isError && (
        <p role="alert" className="text-sm text-danger-ink">
          {isNotFound(open.error) ? 'Not found or no access' : 'Could not open this item.'}
        </p>
      )}
      {items.length === 0 ? (
        <Card>
          <EmptyState icon={InboxIcon} title="Nothing needs you right now." />
        </Card>
      ) : (
        <ul className="flex flex-col gap-2">
          {items.map((n) => (
            <li key={n.id} data-testid="inbox-item" data-priority={n.priority}>
              <Card className="flex items-center justify-between gap-3 p-3 text-sm">
                <span className="flex min-w-0 items-center gap-3">
                  <span
                    aria-hidden={n.state !== 'created'}
                    className={`size-2 shrink-0 rounded-full ${n.state === 'created' ? 'bg-accent' : 'bg-transparent'}`}
                  />
                  <Badge tone={PRIORITY_TONE[n.priority] ?? 'neutral'}>P{n.priority}</Badge>
                  <span className="flex min-w-0 items-center gap-2 text-ink-strong">
                    <span className="text-ink-muted">
                      <SubjectIcon kind={n.subjectKind} />
                    </span>
                    <span className="truncate">{notificationLine(n)}</span>
                  </span>
                  {n.state === 'created' && (
                    <span className="text-xs font-medium text-accent-ink">New</span>
                  )}
                  <time dateTime={n.createdAt} className="shrink-0 text-xs text-ink-muted">
                    {relativeTime(n.createdAt, now)}
                  </time>
                </span>
                <Button
                  size="sm"
                  disabled={open.isPending}
                  onClick={() =>
                    open.mutate(n.id, {
                      onSuccess: (result) => {
                        const roomId = result.subject.roomId;
                        if (roomId)
                          void navigate(`/rooms/${roomId}${PANEL_OF[result.subject.kind] ?? ''}`);
                      },
                    })
                  }
                >
                  Open
                </Button>
              </Card>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
