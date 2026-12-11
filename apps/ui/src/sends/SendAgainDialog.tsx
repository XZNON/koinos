import { useState } from 'react';
import { Button } from '../ui/index.js';
import { Dialog } from '../ui/Dialog.js';
import { SEND_AGAIN_ACK, sendAgainRequest } from './send-again.js';

/** Send again after an unknown outcome (D19): a second comment is possible, so the person says so first. */
export function SendAgainDialog({
  pending,
  onConfirm,
  onCancel,
}: {
  pending: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const [ack, setAck] = useState(false);
  return (
    <Dialog label="Send again" onClose={onCancel} className="flex flex-col gap-4">
      <p>
        The first comment may already be in Jira. Sending again creates a new send that needs a
        fresh approval and confirmation.
      </p>
      <label className="flex items-start gap-2 rounded-control bg-warning-soft p-3 text-warning-ink">
        <input
          type="checkbox"
          className="mt-0.5"
          checked={ack}
          onChange={(e) => setAck(e.target.checked)}
        />
        {SEND_AGAIN_ACK}
      </label>
      <div className="flex justify-end gap-2">
        <Button onClick={onCancel}>Close</Button>
        <Button
          variant="primary"
          disabled={sendAgainRequest(ack) === null || pending}
          onClick={onConfirm}
        >
          Send again
        </Button>
      </div>
    </Dialog>
  );
}
