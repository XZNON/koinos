import { LEASE_DEFAULT_MINUTES, LEASE_MAX_MINUTES, type OfferHandoffBody } from '@koinos/contracts';
import { useState } from 'react';
import { useHandoffCommand } from '../api/handoffs.js';
import { usePrincipals } from '../api/places.js';
import { useSession } from '../api/queries.js';
import type { ControlTarget } from './ControlBar.js';
import { Button, Field, Input, Select } from '../ui/index.js';
import { Dialog } from '../ui/Dialog.js';
import { controlChangedNotice } from './stale-generation.js';

/**
 * Offer control (a lease) or hand over ownership (a transfer). The person list is the room's
 * people from `GET /principals?roomId`; the server decides who may receive. The generation sent is
 * the one the page shows now, so after "Control changed" a retry carries the new one and nothing
 * typed is lost.
 */
export function OfferDialog({ target, onClose }: { target: ControlTarget; onClose: () => void }) {
  const people = usePrincipals(target.roomId);
  const session = useSession();
  const [kind, setKind] = useState<'lease' | 'transfer'>('lease');
  const [toId, setToId] = useState('');
  const [minutes, setMinutes] = useState(LEASE_DEFAULT_MINUTES);
  const offer = useHandoffCommand<Omit<OfferHandoffBody, 'commandKey'>>((api, commandKey, body) =>
    api.offer({ ...body, commandKey }),
  );
  const notice = controlChangedNotice(offer.error);
  const candidates = (people.data ?? []).filter(
    (p) => p.kind === 'user' && p.id !== session.data?.actor.id,
  );
  const validMinutes = Number.isInteger(minutes) && minutes >= 1 && minutes <= LEASE_MAX_MINUTES;
  const ready = toId !== '' && (kind === 'transfer' || validMinutes);

  return (
    <Dialog label="Offer control" onClose={onClose}>
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (!ready || offer.isPending) return;
          offer.mutate(
            {
              kind,
              ...(target.kind === 'task' ? { taskId: target.id } : { roomId: target.id }),
              toPrincipalId: toId,
              expectedGeneration:
                kind === 'lease' ? target.controlGeneration : target.ownershipGeneration,
              ...(kind === 'lease' ? { leaseMinutes: minutes } : {}),
            },
            { onSuccess: onClose },
          );
        }}
      >
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 text-base font-semibold text-ink-strong">
            What do you offer?
          </legend>
          <label className="flex items-start gap-2">
            <input
              type="radio"
              className="mt-1"
              checked={kind === 'lease'}
              onChange={() => setKind('lease')}
            />
            Lend control for a while. You can take it back.
          </label>
          <label className="flex items-start gap-2">
            <input
              type="radio"
              className="mt-1"
              checked={kind === 'transfer'}
              onChange={() => setKind('transfer')}
            />
            <span>
              Hand over{' '}
              {target.kind === 'task' ? 'ownership of this task' : 'leadership of this room'}. It is
              permanent, and every pending send needs a fresh approval.
            </span>
          </label>
        </fieldset>
        <Field label="To">
          <Select value={toId} onChange={(e) => setToId(e.target.value)}>
            <option value="">Choose a person</option>
            {candidates.map((p) => (
              <option key={p.id} value={p.id}>
                {p.displayName}
              </option>
            ))}
          </Select>
        </Field>
        {kind === 'lease' && (
          <Field label={`Minutes (at most ${LEASE_MAX_MINUTES})`}>
            <Input
              type="number"
              min={1}
              max={LEASE_MAX_MINUTES}
              value={minutes}
              onChange={(e) => setMinutes(Number(e.target.value))}
            />
          </Field>
        )}
        {notice && (
          <p role="alert" data-testid="control-changed" className="text-warning-ink">
            {notice}
          </p>
        )}
        {offer.isError && !notice && (
          <p role="alert" className="text-danger-ink">
            The offer was not made: {offer.error.message}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <Button onClick={onClose}>Close</Button>
          <Button type="submit" variant="primary" disabled={!ready || offer.isPending}>
            {kind === 'lease' ? 'Offer control' : 'Offer transfer'}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
