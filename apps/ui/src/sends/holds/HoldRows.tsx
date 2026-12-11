import type { ActionDto } from '@koinos/contracts';
import { Pause } from 'lucide-react';
import { useState } from 'react';
import { ApiError } from '../../api/client.js';
import { useGrantClearance } from '../../api/releases.js';
import { useHoldStep, usePlaceHold, type HoldVerb } from '../../api/holds.js';
import { Button, Field, Input } from '../../ui/index.js';
import { Dialog } from '../../ui/Dialog.js';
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
  hint,
  onSubmit,
  onCancel,
}: {
  label: string;
  pending: boolean;
  hint: string | null;
  onSubmit: (reason: string) => void;
  onCancel: () => void;
}) {
  const [reason, setReason] = useState('');
  return (
    <Dialog label={label} onClose={onCancel} className="flex flex-col gap-4">
      <Field label="Reason">
        <Input value={reason} onChange={(e) => setReason(e.target.value)} />
      </Field>
      {hint && (
        <p role="alert" className="text-danger-ink">
          {hint}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Button onClick={onCancel}>Close</Button>
        <Button
          variant="primary"
          disabled={!reasonReady(reason) || pending}
          onClick={() => onSubmit(reason.trim())}
        >
          Submit
        </Button>
      </div>
    </Dialog>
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
    <div data-testid="holds" className="flex flex-col gap-2">
      {rows.map((row) => (
        <div
          key={row.holdId}
          data-testid="hold-row"
          data-kind={row.kind}
          className="rounded-control bg-warning-soft p-2 text-warning-ink"
        >
          <p className="flex items-start gap-2">
            <Pause
              aria-hidden
              size={16}
              strokeWidth={1.5}
              absoluteStrokeWidth
              className="mt-0.5 shrink-0"
            />
            <span>{row.text}</span>
          </p>
          {row.buttons.length > 0 && (
            <div className="mt-2 flex gap-2">
              {row.buttons.map((b) => (
                <Button
                  key={b.id}
                  size="sm"
                  disabled={step.isPending || grant.isPending}
                  onClick={() =>
                    b.needsReason
                      ? setOpen({ holdId: row.holdId, id: b.id })
                      : run(row.holdId, b.id)
                  }
                >
                  {b.label}
                </Button>
              ))}
            </div>
          )}
          {open !== null && open !== 'place' && open.holdId === row.holdId && (
            <ReasonDialog
              hint={hint}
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
          <Button size="sm" onClick={() => setOpen('place')}>
            Place hold
          </Button>
          {open === 'place' && (
            <ReasonDialog
              hint={hint}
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
      {hint && open === null && (
        <p role="status" className="text-ink-muted">
          {hint}
        </p>
      )}
    </div>
  );
}
