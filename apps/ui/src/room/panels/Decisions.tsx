import { useState } from 'react';
import { isNotFound } from '../../api/client.js';
import { useDecideRevision, useRoomDecisions, type RevisionVerb } from '../../api/decisions.js';
import { useSession } from '../../api/queries.js';
import { decisionRows, WHO_CAN_CREATE } from '../../decisions/panel-state.js';
import { RecordDecisionDialog } from '../../decisions/RecordDecisionDialog.js';

const LABEL: Record<RevisionVerb, string> = {
  approve: 'Approve',
  reject: 'Reject',
  withdraw: 'Withdraw',
};

/** Room · decisions (10 §2): keys with the approved head, proposals to decide and the history. */
export function Decisions({ roomId }: { roomId: string }) {
  const decisions = useRoomDecisions(roomId);
  const session = useSession();
  const decide = useDecideRevision(roomId);
  const [recording, setRecording] = useState(false);
  const [hint, setHint] = useState<string | null>(null);
  if (isNotFound(decisions.error)) return <p className="p-3 text-sm">Not found or no access</p>;
  if (!decisions.data) return <p className="p-3 text-sm text-gray-500">Loading…</p>;
  const rows = decisionRows(decisions.data, session.data?.actor.id ?? '');

  return (
    <div className="flex flex-col gap-3 p-3 text-sm">
      <p className="text-xs text-gray-600">{WHO_CAN_CREATE}</p>
      <div>
        <button
          type="button"
          className="rounded border border-gray-400 px-2 py-1"
          onClick={() => setRecording(true)}
        >
          Record decision
        </button>
        {recording && <RecordDecisionDialog roomId={roomId} onClose={() => setRecording(false)} />}
      </div>
      {rows.length === 0 && <p className="text-gray-600">No decisions yet.</p>}
      {rows.map((row) => (
        <section key={row.decision.id} aria-label={row.decision.key} data-testid="decision">
          <h3 className="font-medium">{row.decision.key}</h3>
          <p data-testid="decision-head">{row.headLine}</p>
          {row.proposed.map(({ revision, buttons }) => (
            <div key={revision.id} data-testid="decision-proposal" className="mt-1">
              <p>
                Proposed v{revision.revNo}: {revision.value}
                {revision.proposedInRunId ? ' (proposed by an agent run)' : ''}
              </p>
              <div className="mt-1 flex gap-2">
                {buttons.map((verb) => (
                  <button
                    key={verb}
                    type="button"
                    className="rounded border border-gray-400 px-2 py-1 disabled:opacity-50"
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
                  </button>
                ))}
              </div>
            </div>
          ))}
          {row.history.length > 0 && (
            <ul className="mt-1 text-xs text-gray-600">
              {row.history.map((r) => (
                <li key={r.id}>
                  v{r.revNo} {r.status}: {r.value}
                </li>
              ))}
            </ul>
          )}
        </section>
      ))}
      {hint && <p role="status">{hint}</p>}
    </div>
  );
}
