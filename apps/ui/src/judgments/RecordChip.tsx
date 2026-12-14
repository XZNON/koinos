import type { MessageDto } from '@koinos/contracts';
import { useState } from 'react';
import { useDismissJudgment, useSubjectJudgment } from '../api/judgments.js';
import { Button } from '../ui/index.js';
import { RecordDecisionDialog } from '../decisions/RecordDecisionDialog.js';
import { CHIP_TEXT } from './view.js';

/**
 * "Record?" on a decision-like message (S12): shown only to the author and to members with
 * `decision_authority` (the room's `myRoles`), and only while the advisory is active. It opens the
 * Record decision dialog; it never records anything itself.
 */
export function RecordChip({ message }: { message: MessageDto }) {
  const judgment = useSubjectJudgment(message.roomId, 'message', message.id);
  const dismiss = useDismissJudgment(message.roomId);
  const [open, setOpen] = useState(false);
  // The server decides who may record (`viewerCan`); the UI never derives it.
  if (judgment?.op !== 'decision_chip' || !message.viewerCan.recordDecision) return null;
  return (
    <>
      <span
        data-testid="record-chip"
        title={CHIP_TEXT}
        className="inline-flex items-center gap-1 rounded-full bg-advisory-soft py-0.5 pr-1 pl-2.5 text-xs font-medium text-advisory-ink"
      >
        <span>Advisory</span>
        <Button
          variant="ghost"
          size="sm"
          className="h-5 rounded-full px-2 text-xs text-advisory-ink hover:bg-advisory-hover hover:text-advisory-ink"
          onClick={() => setOpen(true)}
        >
          Record?
        </Button>
        <Button
          variant="ghost"
          size="sm"
          aria-label="Dismiss the Record? suggestion"
          className="h-5 rounded-full px-2 text-xs text-advisory-ink hover:bg-advisory-hover hover:text-advisory-ink"
          disabled={dismiss.isPending}
          onClick={() => dismiss.mutate({ judgmentId: judgment.judgmentId })}
        >
          Dismiss
        </Button>
      </span>
      {open && (
        <RecordDecisionDialog
          roomId={message.roomId}
          prefill={message.body}
          sourceMessageIds={[message.id]}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}
