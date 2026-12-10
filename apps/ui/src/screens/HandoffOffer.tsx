import type { HandoffDto } from '@koinos/contracts';
import { Link, useParams } from 'react-router';
import { isNotFound } from '../api/client.js';
import { useHandoff, useHandoffCommand } from '../api/handoffs.js';
import { attribute } from '../lib/attribution.js';
import { TransferBanner } from '../control/TransferBanner.js';
import { clockTime } from '../control/control-bar.js';
import { controlChangedNotice } from '../control/stale-generation.js';
import { NotFound } from './NotFound.js';

const STATE_LINE: Record<HandoffDto['state'], string> = {
  offered: 'Waiting for an answer',
  active: 'Active',
  pending_checkpoint: 'Waiting for running work',
  accepted: 'Accepted',
  declined: 'Declined',
  cancelled: 'Cancelled',
  returned: 'Returned',
  revoked: 'Taken back',
  expired: 'Expired',
};

const button = 'rounded border border-gray-500 px-3 py-1 disabled:opacity-50';

function lengthLine(h: HandoffDto): string {
  if (h.kind === 'transfer')
    return 'Permanent. Ownership moves; pending sends need a fresh approval.';
  if (h.state === 'active' && h.leaseExpiresAt) return `Lease until ${clockTime(h.leaseExpiresAt)}`;
  return `Lease. Control returns to ${h.from.displayName} when it ends.`;
}

/** The Handoff offer screen (10 §2): kind, target, parties, length and expiry, and the buttons the server allows. */
export function HandoffOffer() {
  const { handoffId } = useParams();
  const handoff = useHandoff(handoffId ?? '');
  const accept = useHandoffCommand<{ expectedGeneration: number }>((api, key, input) =>
    api.accept(handoffId ?? '', { commandKey: key, ...input }),
  );
  const decide = useHandoffCommand<{ verb: 'decline' | 'cancel' | 'return' | 'revoke' }>(
    (api, key, input) => api.decide(handoffId ?? '', input.verb, key),
  );
  if (!handoffId || isNotFound(handoff.error)) return <NotFound />;
  if (handoff.isError)
    return <p className="p-6 text-sm text-red-700">Could not load this offer.</p>;
  if (!handoff.data) return <p className="p-6 text-sm text-gray-500">Loading…</p>;
  const h = handoff.data;
  const can = h.viewerCan;
  const notice = controlChangedNotice(accept.error) ?? controlChangedNotice(decide.error);
  const failure = [accept.error, decide.error].find((e) => e && !controlChangedNotice(e)) as
    Error | undefined;
  const targetPath = h.target.kind === 'task' ? `/tasks/${h.target.id}` : `/rooms/${h.roomId}`;

  return (
    <article className="mx-auto flex max-w-xl flex-col gap-3 p-6 text-sm">
      <h1 className="text-lg font-semibold">
        {h.kind === 'lease' ? 'Control lease' : 'Transfer of ownership'}
      </h1>
      <dl className="grid grid-cols-[8rem_1fr] gap-1">
        <dt className="text-gray-500">For</dt>
        <dd>
          <Link className="underline" to={targetPath}>
            {h.target.name}
          </Link>{' '}
          ({h.target.kind})
        </dd>
        <dt className="text-gray-500">From</dt>
        <dd>{attribute(h.from).name}</dd>
        <dt className="text-gray-500">To</dt>
        <dd>{attribute(h.to).name}</dd>
        <dt className="text-gray-500">Length</dt>
        <dd data-testid="handoff-length">{lengthLine(h)}</dd>
        <dt className="text-gray-500">Offer expires</dt>
        <dd>{clockTime(h.offerExpiresAt)}</dd>
        <dt className="text-gray-500">State</dt>
        <dd data-testid="handoff-state">{STATE_LINE[h.state]}</dd>
      </dl>

      {h.state === 'pending_checkpoint' && <TransferBanner handoff={h} />}
      {accept.isSuccess && h.state === 'pending_checkpoint' && (
        <p role="status">Waiting for running work. The transfer completes by itself.</p>
      )}
      {notice && (
        <p role="alert" data-testid="control-changed" className="text-amber-800">
          {notice} This offer was made against an earlier state, so it can no longer be accepted:
          decline it and ask for a new one.
        </p>
      )}
      {failure && (
        <p role="alert" className="text-red-700">
          That did not go through: {failure.message}
        </p>
      )}

      <div className="flex flex-wrap gap-2">
        {can.accept && (
          <button
            type="button"
            className={button}
            disabled={accept.isPending}
            onClick={() => accept.mutate({ expectedGeneration: h.expectedGeneration })}
          >
            Accept
          </button>
        )}
        {can.decline && (
          <button
            type="button"
            className={button}
            disabled={decide.isPending}
            onClick={() => decide.mutate({ verb: 'decline' })}
          >
            Decline
          </button>
        )}
        {can.cancel && (
          <button
            type="button"
            className={button}
            disabled={decide.isPending}
            onClick={() => decide.mutate({ verb: 'cancel' })}
          >
            Cancel offer
          </button>
        )}
        {can.return && (
          <button
            type="button"
            className={button}
            disabled={decide.isPending}
            onClick={() => decide.mutate({ verb: 'return' })}
          >
            Return
          </button>
        )}
        {can.revoke && (
          <button
            type="button"
            className={button}
            disabled={decide.isPending}
            onClick={() => decide.mutate({ verb: 'revoke' })}
          >
            Take back
          </button>
        )}
      </div>
    </article>
  );
}
