import { Link } from 'react-router';
import { useAuditEvents, useRoomDetail } from '../api/places.js';
import { renderEvent } from '../room/event-renderers/index.js';

/**
 * The single mount point for non-message feed events in the chat timeline (#25 ruling 11): asks the
 * append-only event-renderer registry for a line per event and skips kinds with no renderer.
 */
export function TimelineEvents({ roomId }: { roomId: string }) {
  const { events } = useAuditEvents(roomId);
  const detail = useRoomDetail(roomId);
  // Only people the viewer can already read in this room (members, lead, controller) are named.
  const names = new Map<string, string>();
  for (const p of [
    ...(detail.data?.members.map((m) => m.principal) ?? []),
    ...(detail.data?.lead ? [detail.data.lead] : []),
    ...(detail.data?.controller ? [detail.data.controller] : []),
  ]) {
    names.set(p.id, p.displayName);
  }
  const lines = events
    .map((e) => ({ seq: e.seq, at: e.createdAt, line: renderEvent(e, roomId, names) }))
    .filter((x) => x.line !== null);
  if (lines.length === 0) return null;
  return (
    <ul aria-label="Activity" className="flex flex-col gap-1 px-4 pb-3 text-xs text-ink-muted">
      {lines.map(({ seq, at, line }) => (
        <li key={seq} data-testid="timeline-event">
          <time className="mr-2 tabular-nums" dateTime={at}>
            {new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}
          </time>
          {line?.to ? (
            <Link className="underline hover:text-ink-strong" to={line.to}>
              {line.text}
            </Link>
          ) : (
            line?.text
          )}
        </li>
      ))}
    </ul>
  );
}
