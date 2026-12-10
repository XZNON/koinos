import type { MessageDto } from '@koinos/contracts';
import { useState } from 'react';
import { RecordDecisionDialog } from '../../decisions/RecordDecisionDialog.js';

/** "Record decision" under a message, prefilled with its text and cited as the source. */
export function RecordDecisionAction({ message }: { message: MessageDto }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="text-xs underline" onClick={() => setOpen(true)}>
        Record decision
      </button>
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
