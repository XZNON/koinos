import { useState } from 'react';
import { EVENT_KINDS } from '@koinos/contracts';
import { useAuditEvents, useRoomDetail } from '../../api/places.js';
import { attribute, byClause } from '../../lib/attribution.js';

/** Room · audit (10 §2): time, kind, actor, real principal and subject; filter by kind. */
export function Audit({ roomId }: { roomId: string }) {
  const { events, failed } = useAuditEvents(roomId);
  const room = useRoomDetail(roomId);
  const [kind, setKind] = useState('');

  const people = new Map<string, string>();
  for (const m of room.data?.members ?? []) people.set(m.principal.id, m.principal.displayName);
  const shown = events.filter((e) => !kind || e.kind === kind);

  if (failed) return <p className="p-3 text-sm">You no longer have access to this room</p>;
  return (
    <div className="p-3 text-sm">
      <label className="mb-2 flex items-center gap-2">
        Kind
        <select
          className="rounded border border-gray-300 p-1"
          value={kind}
          onChange={(e) => setKind(e.target.value)}
        >
          <option value="">All</option>
          {EVENT_KINDS.map((k) => (
            <option key={k} value={k}>
              {k}
            </option>
          ))}
        </select>
      </label>
      {shown.length === 0 ? (
        <p className="text-gray-600">No events.</p>
      ) : (
        <ul className="flex flex-col gap-1">
          {[...shown].reverse().map((e) => {
            const who = attribute(e.actor);
            return (
              <li key={e.seq} data-testid="audit-row">
                <time className="mr-2 text-xs text-gray-600" dateTime={e.createdAt}>
                  {new Date(e.createdAt).toLocaleTimeString()}
                </time>
                <span className="font-mono text-xs">{e.kind}</span> · {who.name}
                {who.labels.length > 0 ? ` (${who.labels.join(', ')})` : ''}
                {byClause(e.actor.id, e.realPrincipalId, people)} · {e.subjectKind}{' '}
                <span className="text-xs text-gray-500">{e.subjectId.slice(0, 8)}</span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
