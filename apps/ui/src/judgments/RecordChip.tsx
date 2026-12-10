import type { MessageDto } from '@koinos/contracts';
import { useState } from 'react';
import { useDismissJudgment, useSubjectJudgment } from '../api/judgments.js';
import { useRoomDetail } from '../api/places.js';
import { useSession } from '../api/queries.js';
import { RecordDecisionDialog } from '../decisions/RecordDecisionDialog.js';
import { CHIP_TEXT, canSeeRecordChip } from './view.js';

/**
 * "Record?" on a decision-like message (S12): shown only to the author and to members with
 * `decision_authority` (the room's `myRoles`), and only while the advisory is active. It opens the
 * Record decision dialog; it never records anything itself.
 */
export function RecordChip({ message }: { message: MessageDto }) {
  const judgment = useSubjectJudgment(message.roomId, 'message', message.id);
  const room = useRoomDetail(message.roomId);
  const viewerId = useSession().data?.actor.id ?? '';
  const dismiss = useDismissJudgment(message.roomId);
  const [open, setOpen] = useState(false);
  if (
    judgment?.op !== 'decision_chip' ||
    !canSeeRecordChip({
      authorId: message.author.id,
      viewerId,
      roles: room.data?.myRoles ?? [],
    })
  ) {
    return null;
  }
  return (
    <>
      <span
        data-testid="record-chip"
        title={CHIP_TEXT}
        className="inline-flex items-center gap-1 rounded bg-yellow-50 px-1 text-xs text-yellow-900"
      >
        <span>Advisory</span>
        <button type="button" className="underline" onClick={() => setOpen(true)}>
          Record?
        </button>
        <button
          type="button"
          aria-label="Dismiss the Record? suggestion"
          className="underline"
          disabled={dismiss.isPending}
          onClick={() => dismiss.mutate({ judgmentId: judgment.judgmentId })}
        >
          Dismiss
        </button>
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
