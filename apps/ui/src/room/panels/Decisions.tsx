import { Gavel } from 'lucide-react';
import { useState } from 'react';
import { isNotFound } from '../../api/client.js';
import { useDecideRevision, useRoomDecisions, type RevisionVerb } from '../../api/decisions.js';
import { decisionRows, revisionLine, WHO_CAN_CREATE } from '../../decisions/panel-state.js';
import { Badge, Button, EmptyState, Panel } from '../../ui/index.js';
import { RecordDecisionDialog } from '../../decisions/RecordDecisionDialog.js';

const LABEL: Record<RevisionVerb, string> = {
  approve: 'Approve',
  reject: 'Reject',
  withdraw: 'Withdraw',
};

/** Room · decisions (10 §2): keys with the approved head, proposals to decide and the history. */
export function Decisions({ roomId }: { roomId: string }) {
  const decisions = useRoomDecisions(roomId);
  const decide = useDecideRevision(roomId);
  const [recording, setRecording] = useState(false);
  const [hint, setHint] = useState<string | null>(null);
  if (isNotFound(decisions.error)) return <p className="p-3 text-sm">Not found or no access</p>;
  if (!decisions.data) return <p className="p-3 text-sm text-ink-muted">Loading…</p>;
  const rows = decisionRows(decisions.data);

  return (
    <div className="flex flex-col gap-3 p-3 text-sm">
      <p className="text-xs text-ink-muted">{WHO_CAN_CREATE}</p>
      <div>
        <Button onClick={() => setRecording(true)}>Record decision</Button>
        {recording && <RecordDecisionDialog roomId={roomId} onClose={() => setRecording(false)} />}
      </div>
      {rows.length === 0 && <EmptyState icon={Gavel} title="No decisions yet." />}
      {rows.map((row) => (
        <Panel
          key={row.decision.id}
          role="region"
          aria-label={row.decision.key}
          data-testid="decision"
          className="flex flex-col gap-2"
        >
          <h3 className="flex items-center gap-2 font-semibold text-ink-strong">
            <Badge tone="accent" className="font-mono">
              {row.decision.key}
            </Badge>
          </h3>
          <p data-testid="decision-head" className="text-ink-strong">
            {row.headLine}
          </p>
          {row.proposed.map(({ revision, buttons }) => (
            <div
              key={revision.id}
              data-testid="decision-proposal"
              className="flex flex-col gap-2 rounded-control bg-info-soft p-2 text-info-ink"
            >
              <p>
                {revisionLine(revision)}
                {revision.proposedInRunId ? ' (proposed by an agent run)' : ''}
              </p>
              <div className="flex gap-2">
                {buttons.map((verb) => (
                  <Button
                    key={verb}
                    size="sm"
                    variant={verb === 'approve' ? 'primary' : 'secondary'}
                    disabled={decide.isPending}
                    onClick={() => {
                      setHint(null);
                      decide.mutate(
                        {
                          revisionId: revision.id,
                          verb,
                          expectedHeadRevNo: row.expectedHeadRevNo,
                        },
                        {
                          onError: () =>
                            setHint('That did not go through. The decision may have changed.'),
                        },
                      );
                    }}
                  >
                    {LABEL[verb]}
                  </Button>
                ))}
              </div>
            </div>
          ))}
          {row.history.length > 0 && (
            <ul className="flex flex-col gap-1 border-l border-line pl-3 text-xs text-ink-muted">
              {row.history.map((r) => (
                <li key={r.id}>{revisionLine(r)}</li>
              ))}
            </ul>
          )}
        </Panel>
      ))}
      {hint && <p role="status">{hint}</p>}
    </div>
  );
}
