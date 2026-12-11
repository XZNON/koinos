import { useState } from 'react';
import { EVENT_KINDS } from '@koinos/contracts';
import { useAuditEvents, useRoomDetail } from '../../api/places.js';
import { ScrollText } from 'lucide-react';
import { EmptyState, Select } from '../../ui/index.js';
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
      <label className="mb-3 flex items-center gap-2 text-ink-strong">
        Kind
        <Select dense value={kind} onChange={(e) => setKind(e.target.value)}>
          <option value="">All</option>
          {EVENT_KINDS.map((k) => (
            <option key={k} value={k}>
              {k}
            </option>
          ))}
        </Select>
      </label>
      {shown.length === 0 ? (
        <EmptyState icon={ScrollText} title="No events." />
      ) : (
        <div className="overflow-x-auto overscroll-contain">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-line text-ink-muted">
                <th scope="col" className="py-1 pr-2 font-medium">
                  Time
                </th>
                <th scope="col" className="py-1 pr-2 font-medium">
                  Event
                </th>
                <th scope="col" className="py-1 pr-2 font-medium">
                  Actor
                </th>
                <th scope="col" className="py-1 font-medium">
                  Subject
                </th>
              </tr>
            </thead>
            <tbody>
              {[...shown].reverse().map((e) => {
                const who = attribute(e.actor);
                return (
                  <tr
                    key={e.seq}
                    data-testid="audit-row"
                    className="border-b border-line align-top"
                  >
                    <td className="py-1.5 pr-2 whitespace-nowrap text-ink-muted tabular-nums">
                      <time dateTime={e.createdAt}>
                        {new Date(e.createdAt).toLocaleTimeString()}
                      </time>
                    </td>
                    <td className="py-1.5 pr-2 font-mono text-ink-strong">{e.kind}</td>
                    <td className="py-1.5 pr-2 text-ink">
                      {who.name}
                      {who.labels.length > 0 ? ` (${who.labels.join(', ')})` : ''}
                      {byClause(e.actor.id, e.realPrincipalId, people)}
                    </td>
                    <td className="py-1.5 text-ink">
                      {e.subjectKind}{' '}
                      <span className="font-mono text-ink-muted">{e.subjectId.slice(0, 8)}</span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
