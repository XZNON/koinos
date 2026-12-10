import type { JudgmentRef } from '@koinos/contracts';
import { useDismissJudgment } from '../api/judgments.js';
import { advisoryLines } from './view.js';

/**
 * The yellow advisory under a subject: "Advisory · May conflict with <key> vN", one line per
 * decision. Never styled as a state; Dismiss hides it for everyone in the room.
 */
export function AdvisoryNote({
  roomId,
  judgmentId,
  refs,
}: {
  roomId: string;
  judgmentId: string;
  refs: readonly JudgmentRef[];
}) {
  const dismiss = useDismissJudgment(roomId);
  return (
    <div
      role="note"
      data-testid="advisory-note"
      className="mt-1 flex items-start justify-between gap-2 rounded bg-yellow-50 p-2 text-xs text-yellow-900"
    >
      <ul>
        {advisoryLines(refs).map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
      <button
        type="button"
        className="underline"
        disabled={dismiss.isPending}
        onClick={() => dismiss.mutate({ judgmentId })}
      >
        Dismiss
      </button>
    </div>
  );
}
