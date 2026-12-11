import type { DecisionDto } from '@koinos/contracts';
import { useState } from 'react';
import { ApiError } from '../api/client.js';
import { useProposeDecision, useRoomDecisions } from '../api/decisions.js';
import { Button, Field, Input, Textarea } from '../ui/index.js';
import { Dialog } from '../ui/Dialog.js';

/**
 * Record decision (10 §3): a key, a value and a rationale, prefilled from a message. An existing
 * key sends its approved head as `expectedHeadRevNo`, so a moved head is refused rather than
 * overwritten. Reused by S12's "Record?" chip.
 */
export function RecordDecisionDialog({
  roomId,
  prefill,
  sourceMessageIds,
  onClose,
}: {
  roomId: string;
  prefill?: string;
  sourceMessageIds?: string[];
  onClose: () => void;
}) {
  const decisions = useRoomDecisions(roomId);
  const propose = useProposeDecision(roomId);
  const [key, setKey] = useState('');
  const [value, setValue] = useState(prefill?.slice(0, 4000) ?? '');
  const [rationale, setRationale] = useState('');
  const [hint, setHint] = useState<string | null>(null);
  const existing: DecisionDto | undefined = decisions.data?.find(
    (d) => d.key.toLowerCase() === key.trim().toLowerCase() && d.roomId === roomId,
  );
  const ready = key.trim() !== '' && value.trim() !== '';

  return (
    <Dialog label="Record decision" onClose={onClose}>
      <form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          setHint(null);
          propose.mutate(
            {
              key: key.trim(),
              value: value.trim(),
              rationale,
              sourceMessageIds: sourceMessageIds ?? [],
              expectedHeadRevNo: existing?.headRevNo ?? 0,
              releaseScope: existing?.releaseScope ?? 'room',
            },
            {
              onSuccess: onClose,
              onError: (err) =>
                setHint(
                  err instanceof ApiError && err.code === 'head_moved'
                    ? 'This decision changed while you were writing. Close and reopen it.'
                    : 'The decision was not recorded. Try again.',
                ),
            },
          );
        }}
      >
        <Field
          label="Decision key"
          hint={
            existing
              ? `This key exists; your proposal becomes its next revision after v${existing.headRevNo}.`
              : undefined
          }
        >
          <Input value={key} onChange={(e) => setKey(e.target.value)} />
        </Field>
        <Field label="Decision value">
          <Textarea value={value} onChange={(e) => setValue(e.target.value)} />
        </Field>
        <Field label="Why">
          <Input value={rationale} onChange={(e) => setRationale(e.target.value)} />
        </Field>
        {hint && (
          <p role="status" className="text-danger-ink">
            {hint}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <Button onClick={onClose}>Close</Button>
          <Button type="submit" variant="primary" disabled={!ready || propose.isPending}>
            Propose decision
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
