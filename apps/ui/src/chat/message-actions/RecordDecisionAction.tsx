import type { MessageDto } from '@koinos/contracts';
import { ClipboardCheck } from 'lucide-react';
import { useState } from 'react';
import { Button } from '../../ui/index.js';
import { RecordDecisionDialog } from '../../decisions/RecordDecisionDialog.js';

/** "Record decision" under a message, prefilled with its text and cited as the source. */
export function RecordDecisionAction({ message }: { message: MessageDto }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        variant="ghost"
        size="sm"
        aria-label="Record decision"
        className="text-ink-muted [@media(hover:none)]:size-10 [@media(hover:none)]:px-0"
        onClick={() => setOpen(true)}
      >
        <ClipboardCheck
          aria-hidden
          size={16}
          strokeWidth={1.5}
          absoluteStrokeWidth
          className="hidden [@media(hover:none)]:block"
        />
        <span className="[@media(hover:none)]:hidden">Record decision</span>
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
