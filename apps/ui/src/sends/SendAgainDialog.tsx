import { useState } from 'react';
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
    <div role="dialog" aria-label="Send again" className="mt-2 rounded border border-gray-400 p-3">
      <p>
        The first comment may already be in Jira. Sending again creates a new send that needs a
        fresh approval and confirmation.
      </p>
      <label className="mt-2 flex items-center gap-2">
        <input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} />
        {SEND_AGAIN_ACK}
      </label>
      <div className="mt-2 flex gap-2">
        <button
          type="button"
          className="rounded border border-gray-400 px-2 py-1 disabled:opacity-50"
          disabled={sendAgainRequest(ack) === null || pending}
          onClick={onConfirm}
        >
          Send again
        </button>
        <button type="button" className="px-2 py-1 underline" onClick={onCancel}>
          Close
        </button>
      </div>
    </div>
  );
}
