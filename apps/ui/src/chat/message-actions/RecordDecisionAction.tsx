import type { MessageDto } from '@koinos/contracts';
import { useState } from 'react';
import { Button } from '../../ui/index.js';
import { RecordDecisionDialog } from '../../decisions/RecordDecisionDialog.js';

/** "Record decision" under a message, prefilled with its text and cited as the source. */
export function RecordDecisionAction({ message }: { message: MessageDto }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="ghost" size="sm" className="text-ink-muted" onClick={() => setOpen(true)}>
        Record decision
      </Button>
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
