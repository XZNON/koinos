import type { JudgmentRef } from '@koinos/contracts';
import { Lightbulb } from 'lucide-react';
import { useDismissJudgment } from '../api/judgments.js';
import { Button } from '../ui/index.js';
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
      className="mt-2 flex items-start justify-between gap-2 rounded-card border border-advisory-line bg-advisory-soft p-2 text-xs text-advisory-ink"
    >
      <div className="flex items-start gap-2">
        <Lightbulb
          aria-hidden
          size={16}
          strokeWidth={1.5}
          absoluteStrokeWidth
          className="mt-0.5 shrink-0"
        />
        <ul>
          {advisoryLines(refs).map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      </div>
      <Button
        variant="ghost"
        size="sm"
        className="shrink-0 text-advisory-ink hover:bg-advisory-hover hover:text-advisory-ink"
        disabled={dismiss.isPending}
        onClick={() => dismiss.mutate({ judgmentId })}
      >
        Dismiss
      </Button>
    </div>
  );
}
