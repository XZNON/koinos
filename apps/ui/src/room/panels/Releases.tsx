import { Send } from 'lucide-react';
import { useState } from 'react';
import { ApiError, isNotFound } from '../../api/client.js';
import { usePublications, usePublicationStep, useRoomName } from '../../api/releases.js';
import type { PublicationVerb } from '../../api/releases.js';
import { Badge, Button, EmptyState, Panel, type Tone } from '../../ui/index.js';
import { emptyLine, releaseError, releaseRows } from '../../releases/panel-state.js';

const LABEL: Record<PublicationVerb, string> = {
  release: 'Release',
  reject: 'Reject',
  withdraw: 'Withdraw',
};

function statusTone(status: string): Tone {
  if (status === 'Released') return 'success';
  if (status.startsWith('Source')) return 'warning';
  return 'info';
}

/** Room · releases (10 §2): this room's answers waiting for, or given, release into another room. */
export function Releases({ roomId }: { roomId: string }) {
  const roomName = useRoomName(roomId).data ?? 'this room';
  const list = usePublications(roomId, 'outgoing');
  const step = usePublicationStep(roomId);
  const [hint, setHint] = useState<string | null>(null);

  // A member who is not direct in this room gets not_found; the panel says who can see answers.
  if (isNotFound(list.error)) return <p className="p-3 text-sm">{emptyLine(roomName)}</p>;
  if (!list.data) return <p className="p-3 text-sm text-ink-muted">Loading…</p>;
  const rows = releaseRows(list.data);
  const canAct = rows.some((r) => r.buttons.length > 0);

  return (
    <div className="flex flex-col gap-3 p-3 text-sm">
      {!canAct && <p className="text-xs text-ink-muted">{emptyLine(roomName)}</p>}
      {rows.length === 0 && <EmptyState icon={Send} title="No answers waiting." />}
      {rows.map((row) => (
        <Panel
          key={row.id}
          role="region"
          data-testid="release-row"
          aria-label={`Answer for ${row.audienceRoom}`}
          className="flex flex-col gap-2"
        >
          <div className="flex items-center gap-2">
            <Badge tone={statusTone(row.status)} data-testid="release-status">
              {row.status}
            </Badge>
            <p className="text-xs text-ink-muted">For {row.audienceRoom}</p>
          </div>
          <p className="whitespace-pre-wrap text-ink-strong" data-testid="release-body">
            {row.body}
          </p>
          {row.citedKeys.length > 0 && (
            <p className="text-xs text-ink-muted">Cites {row.citedKeys.join(', ')}</p>
          )}
          {row.buttons.length > 0 && (
            <div className="flex gap-2 border-t border-line pt-2">
              {row.buttons.map((verb) => (
                <Button
                  key={verb}
                  size="sm"
                  variant={verb === 'release' ? 'primary' : 'secondary'}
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
                        onError: (e) => setHint(releaseError(verb, e instanceof ApiError ? e : {})),
                      },
                    );
                  }}
                >
                  {LABEL[verb]}
                </Button>
              ))}
            </div>
          )}
        </Panel>
      ))}
      {hint && <p role="status">{hint}</p>}
    </div>
  );
}
