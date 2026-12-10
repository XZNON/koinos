import type { ActionDto } from '@koinos/contracts';
import { useState } from 'react';
import { ApiError } from '../../api/client.js';
import { useGrantClearance } from '../../api/releases.js';
import { useHoldStep, usePlaceHold, type HoldVerb } from '../../api/holds.js';
import { holdRows, reasonReady, type HoldButtonId } from './hold-rows.js';

const VERB: Record<Exclude<HoldButtonId, 'grant_clearance'>, HoldVerb> = {
  mark_ready: 'mark-ready',
  backup_clear: 'backup-clear',
  override_stale: 'override-stale',
};

/** A reason field with a submit that stays disabled until the reason is non-blank (D14). */
function ReasonDialog({
  label,
  pending,
  onSubmit,
  onCancel,
}: {
  label: string;
  pending: boolean;
  onSubmit: (reason: string) => void;
  onCancel: () => void;
}) {
  const [reason, setReason] = useState('');
  return (
    <div role="dialog" aria-label={label} className="mt-1 rounded border border-gray-400 p-2">
      <label className="flex flex-col gap-1">
        Reason
        <input
          className="rounded border border-gray-300 p-1"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />
      </label>
      <div className="mt-2 flex gap-2">
        <button
          type="button"
          className="rounded border border-gray-400 px-2 py-1 disabled:opacity-50"
          disabled={!reasonReady(reason) || pending}
          onClick={() => onSubmit(reason.trim())}
        >
          Submit
        </button>
        <button type="button" className="px-2 py-1 underline" onClick={onCancel}>
          Close
        </button>
      </div>
    </div>
  );
}

/**
 * The hold rows of the Send card (10 §4.4) and its "Place hold" button. Buttons come from each
 * hold's server `viewer` flags and the action's `viewer.canPlaceHold`. Clearing a hold never sends:
 * the card still needs its own approval and confirmation (D14).
 */
export function HoldRows({ action }: { action: ActionDto }) {
  const step = useHoldStep(action.id);
  const place = usePlaceHold(action.id);
  const grant = useGrantClearance(action.id);
  const [open, setOpen] = useState<{ holdId: string; id: HoldButtonId } | 'place' | null>(null);
  const [hint, setHint] = useState<string | null>(null);
  const rows = holdRows(action.holds);

  const done = {
    onSuccess: () => setOpen(null),
    onError: (e: unknown) =>
      setHint(
        e instanceof ApiError && e.code === 'conflict'
          ? 'That hold changed. Reload and try again.'
          : 'That did not go through. Try again.',
      ),
  };
  const run = (holdId: string, id: HoldButtonId, reason?: string) => {
    setHint(null);
    if (id === 'grant_clearance') {
      grant.mutate({ holdId }, done);
      return;
    }
    step.mutate({ holdId, verb: VERB[id], ...(reason ? { reason } : {}) }, done);
  };

  const canPlace = action.viewer.canPlaceHold && action.state === 'proposed';
  if (rows.length === 0 && !canPlace) return null;
  return (
    <div data-testid="holds" className="mt-2 flex flex-col gap-1">
      {rows.map((row) => (
        <div key={row.holdId} data-testid="hold-row" data-kind={row.kind}>
          <p className="text-gray-800">{row.text}</p>
          {row.buttons.length > 0 && (
            <div className="mt-1 flex gap-2">
              {row.buttons.map((b) => (
                <button
                  key={b.id}
                  type="button"
                  className="rounded border border-gray-400 px-2 py-1 disabled:opacity-50"
                  disabled={step.isPending || grant.isPending}
                  onClick={() =>
                    b.needsReason
                      ? setOpen({ holdId: row.holdId, id: b.id })
                      : run(row.holdId, b.id)
                  }
                >
                  {b.label}
                </button>
              ))}
            </div>
          )}
          {open !== null && open !== 'place' && open.holdId === row.holdId && (
            <ReasonDialog
              label={row.buttons.find((b) => b.id === open.id)?.label ?? 'Reason'}
              pending={step.isPending}
              onSubmit={(reason) => run(row.holdId, open.id, reason)}
              onCancel={() => setOpen(null)}
            />
          )}
        </div>
      ))}
      {canPlace && (
        <div>
          <button
            type="button"
            className="rounded border border-gray-400 px-2 py-1"
            onClick={() => setOpen('place')}
          >
            Place hold
          </button>
          {open === 'place' && (
            <ReasonDialog
              label="Place hold"
              pending={place.isPending}
              onSubmit={(reason) => {
                setHint(null);
                place.mutate({ reason }, done);
              }}
              onCancel={() => setOpen(null)}
            />
          )}
        </div>
      )}
      {hint && (
        <p role="status" className="text-gray-700">
          {hint}
        </p>
      )}
    </div>
  );
}
