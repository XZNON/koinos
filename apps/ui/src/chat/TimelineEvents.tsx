import { Link } from 'react-router';
import { useAuditEvents } from '../api/places.js';
import { renderEvent } from '../room/event-renderers/index.js';

/**
 * The single mount point for non-message feed events in the chat timeline (#25 ruling 11): asks the
 * append-only event-renderer registry for a line per event and skips kinds with no renderer.
 */
export function TimelineEvents({ roomId }: { roomId: string }) {
  const { events } = useAuditEvents(roomId);
  const lines = events
    .map((e) => ({ seq: e.seq, at: e.createdAt, line: renderEvent(e, roomId) }))
    .filter((x) => x.line !== null);
  if (lines.length === 0) return null;
  return (
    <ul aria-label="Activity" className="flex flex-col gap-1 px-4 pb-2 text-xs text-gray-600">
      {lines.map(({ seq, at, line }) => (
        <li key={seq} data-testid="timeline-event">
          <time className="mr-2" dateTime={at}>
            {new Date(at).toLocaleTimeString()}
          </time>
          {line?.to ? (
            <Link className="underline" to={line.to}>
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
