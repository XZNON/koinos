import { useState } from 'react';
import { ApiError, isNotFound } from '../../api/client.js';
import { usePublications, usePublicationStep, useRoomName } from '../../api/releases.js';
import type { PublicationVerb } from '../../api/releases.js';
import { emptyLine, releaseRows, SOURCE_CHANGED_HINT } from '../../releases/panel-state.js';

const LABEL: Record<PublicationVerb, string> = {
  release: 'Release',
  reject: 'Reject',
  withdraw: 'Withdraw',
};

/** Room · releases (10 §2): this room's answers waiting for, or given, release into another room. */
export function Releases({ roomId }: { roomId: string }) {
  const roomName = useRoomName(roomId).data ?? 'this room';
  const list = usePublications(roomId, 'outgoing');
  const step = usePublicationStep(roomId);
  const [hint, setHint] = useState<string | null>(null);

  // A member who is not direct in this room gets not_found; the panel says who can see answers.
  if (isNotFound(list.error)) return <p className="p-3 text-sm">{emptyLine(roomName)}</p>;
  if (!list.data) return <p className="p-3 text-sm text-gray-500">Loading…</p>;
  const rows = releaseRows(list.data);
  const canAct = rows.some((r) => r.buttons.length > 0);

  return (
    <div className="flex flex-col gap-3 p-3 text-sm">
      {!canAct && <p className="text-xs text-gray-600">{emptyLine(roomName)}</p>}
      {rows.length === 0 && <p className="text-gray-600">No answers waiting.</p>}
      {rows.map((row) => (
        <section
          key={row.id}
          data-testid="release-row"
          aria-label={`Answer for ${row.audienceRoom}`}
        >
          <p className="text-xs font-semibold uppercase text-gray-500" data-testid="release-status">
            {row.status}
          </p>
          <p className="text-xs text-gray-600">For {row.audienceRoom}</p>
          <p className="whitespace-pre-wrap" data-testid="release-body">
            {row.body}
          </p>
          {row.citedKeys.length > 0 && (
            <p className="text-xs text-gray-600">Cites {row.citedKeys.join(', ')}</p>
          )}
          {row.buttons.length > 0 && (
            <div className="mt-1 flex gap-2">
              {row.buttons.map((verb) => (
                <button
                  key={verb}
                  type="button"
                  className="rounded border border-gray-400 px-2 py-1 disabled:opacity-50"
                  disabled={step.isPending}
                  onClick={() => {
                    setHint(null);
                    step.mutate(
                      {
                        id: row.id,
                        verb,
                        ...(verb === 'release' ? { body: row.releaseBody } : {}),
                      },
                      {
                        onError: (e) =>
                          setHint(
                            e instanceof ApiError && e.status === 409
                              ? verb === 'release'
                                ? SOURCE_CHANGED_HINT
                                : 'That answer changed. Reload and try again.'
                              : 'That did not go through. Try again.',
                          ),
                      },
                    );
                  }}
                >
                  {LABEL[verb]}
                </button>
              ))}
            </div>
          )}
        </section>
      ))}
      {hint && <p role="status">{hint}</p>}
    </div>
  );
}
