import type { HandoffDto } from '@koinos/contracts';
import { useState } from 'react';
import { useHandoffCommand } from '../api/handoffs.js';
import { Callout } from '../tasks/Callout.js';
import { Button } from '../ui/index.js';
import { waitingLines } from './stale-generation.js';

/**
 * "Transfer to <person> waits for running work: ..." (10 §4.5). "Cancel running work" is shown to the
 * grantor (the server's `viewerCan.cancel`) and stops each live attempt through the stop route; a
 * send that is being delivered cannot be cancelled and ends on its own (Q15).
 */
export function TransferBanner({ handoff }: { handoff: HandoffDto }) {
  const [failed, setFailed] = useState<string[]>([]);
  const attempts = handoff.waitingFor?.attempts ?? [];
  const stop = useHandoffCommand<{ taskId: string; attemptNo: number; title: string }>(
    async (api, key, input) => {
      try {
        await api.stopAttempt(input.taskId, input.attemptNo, key);
      } catch {
        setFailed((cur) => [...cur, input.title]);
      }
    },
  );
  const lines = waitingLines(handoff.waitingFor);

  return (
    <Callout tone="warning" role="status" data-testid="transfer-banner" className="mt-2">
      <p>
        Transfer to {handoff.to.displayName} waits for running work
        {lines.length > 0 ? ':' : '.'}
      </p>
      {lines.length > 0 && (
        <ul className="ml-4 list-disc">
          {lines.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      )}
      {handoff.viewerCan.cancel && attempts.length > 0 && (
        <Button
          size="sm"
          className="mt-2"
          disabled={stop.isPending}
          onClick={() => {
            setFailed([]);
            for (const a of attempts) {
              stop.mutate({ taskId: a.taskId, attemptNo: a.attemptNo, title: a.title });
            }
          }}
        >
          Cancel running work
        </Button>
      )}
      {failed.length > 0 && (
        <p role="alert" className="mt-1 text-danger-ink">
          Could not stop: {failed.join(', ')}. You may not be allowed to stop it.
        </p>
      )}
    </Callout>
  );
}
