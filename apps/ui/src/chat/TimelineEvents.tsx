import { useState } from 'react';
import { Link } from 'react-router';
import { useAuditEvents, useRoomDetail } from '../api/places.js';
import { renderEvent } from '../room/event-renderers/index.js';
import { readActivityOpen, summarizeActivity, writeActivityOpen } from './activity.js';

const store = () => (typeof sessionStorage === 'undefined' ? null : sessionStorage);

/**
 * The single mount point for non-message feed events in the chat timeline (#25 ruling 11): asks the
 * append-only event-renderer registry for a line per event and skips kinds with no renderer.
 */
export function TimelineEvents({ roomId }: { roomId: string }) {
  // Closed by default; the choice is remembered per room for the session (#132).
  const [openState, setOpenState] = useState<{ roomId: string; open: boolean }>(() => ({
    roomId,
    open: readActivityOpen(store(), roomId),
  }));
  const open = openState.roomId === roomId ? openState.open : readActivityOpen(store(), roomId);
  const toggle = () => {
    writeActivityOpen(store(), roomId, !open);
    setOpenState({ roomId, open: !open });
  };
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
  const { count, newestAt } = summarizeActivity(lines);
  const panelId = `activity-${roomId}`;
  const time = (at: string) =>
    new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  return (
    <div className="px-4 pb-3 text-xs text-ink-muted">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={toggle}
        className="rounded px-1 py-0.5 hover:text-ink-strong focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
      >
        <span aria-hidden="true">{open ? '\u25BE' : '\u25B8'} </span>
        Activity · {count}
        {newestAt && (
          <time className="ml-2 tabular-nums" dateTime={newestAt}>
            {time(newestAt)}
          </time>
        )}
      </button>
      {open && (
        <ul id={panelId} aria-label="Activity" className="mt-1 flex flex-col gap-1">
          {lines.map(({ seq, at, line }) => (
            <li key={seq} data-testid="timeline-event">
              <time className="mr-2 tabular-nums" dateTime={at}>
                {time(at)}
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
      )}
    </div>
  );
}
