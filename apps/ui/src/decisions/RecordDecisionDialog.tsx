import type { DecisionDto } from '@koinos/contracts';
import { useState } from 'react';
import { ApiError } from '../api/client.js';
import { useProposeDecision, useRoomDecisions } from '../api/decisions.js';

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
    <form
      role="dialog"
      aria-label="Record decision"
      className="mt-2 flex flex-col gap-1 rounded border border-gray-400 p-3 text-sm"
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
      <label className="flex flex-col">
        Decision key
        <input
          className="rounded border border-gray-300 p-1"
          value={key}
          onChange={(e) => setKey(e.target.value)}
        />
      </label>
      {existing && (
        <p className="text-xs text-gray-600">
          This key exists; your proposal becomes its next revision after v{existing.headRevNo}.
        </p>
      )}
      <label className="flex flex-col">
        Decision value
        <textarea
          className="rounded border border-gray-300 p-1"
          value={value}
          onChange={(e) => setValue(e.target.value)}
        />
      </label>
      <label className="flex flex-col">
        Why
        <input
          className="rounded border border-gray-300 p-1"
          value={rationale}
          onChange={(e) => setRationale(e.target.value)}
        />
      </label>
      <div className="flex gap-2">
        <button
          type="submit"
          className="rounded border border-gray-400 px-2 py-1 disabled:opacity-50"
          disabled={!ready || propose.isPending}
        >
          Propose decision
        </button>
        <button type="button" className="px-2 py-1 underline" onClick={onClose}>
          Close
        </button>
      </div>
      {hint && (
        <p role="status" className="text-red-700">
          {hint}
        </p>
      )}
    </form>
  );
}
