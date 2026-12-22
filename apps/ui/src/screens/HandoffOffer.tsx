import type { HandoffDto } from '@koinos/contracts';
import { Link, useParams } from 'react-router';
import { isNotFound } from '../api/client.js';
import { useHandoff, useHandoffCommand } from '../api/handoffs.js';
import { attribute } from '../lib/attribution.js';
import { TransferBanner } from '../control/TransferBanner.js';
import { clockTime } from '../control/control-bar.js';
import { controlChangedNotice } from '../control/stale-generation.js';
import { Badge, Button, Panel, type Tone } from '../ui/index.js';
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

const STATE_TONE: Record<HandoffDto['state'], Tone> = {
  offered: 'info',
  active: 'accent',
  pending_checkpoint: 'warning',
  accepted: 'success',
  declined: 'neutral',
  cancelled: 'neutral',
  returned: 'neutral',
  revoked: 'neutral',
  expired: 'neutral',
};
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
    return <p className="p-6 text-sm text-danger-ink">Could not load this offer.</p>;
  if (!handoff.data) return <p className="p-6 text-sm text-ink-muted">Loading…</p>;
  const h = handoff.data;
  const can = h.viewerCan;
  const notice = controlChangedNotice(accept.error) ?? controlChangedNotice(decide.error);
  const failure = [accept.error, decide.error].find((e) => e && !controlChangedNotice(e)) as
    Error | undefined;
  const targetPath = h.target.kind === 'task' ? `/tasks/${h.target.id}` : `/rooms/${h.roomId}`;

  return (
    <article className="workspace-page mx-auto flex max-w-xl flex-col gap-4 p-6 text-sm text-ink">
      <h1 className="detail-title text-ink-strong">
        {h.kind === 'lease' ? 'Control lease' : 'Transfer of ownership'}
      </h1>
      <Panel>
        <dl className="grid grid-cols-[8rem_1fr] gap-x-3 gap-y-2">
          <dt className="text-ink-muted">For</dt>
          <dd>
            <Link className="text-accent-ink underline underline-offset-2" to={targetPath}>
              {h.target.name}
            </Link>{' '}
            ({h.target.kind})
          </dd>
          <dt className="text-ink-muted">From</dt>
          <dd>{attribute(h.from).name}</dd>
          <dt className="text-ink-muted">To</dt>
          <dd>{attribute(h.to).name}</dd>
          <dt className="text-ink-muted">Length</dt>
          <dd data-testid="handoff-length">{lengthLine(h)}</dd>
          <dt className="text-ink-muted">Offer expires</dt>
          <dd>{clockTime(h.offerExpiresAt)}</dd>
          <dt className="text-ink-muted">State</dt>
          <dd>
            <Badge tone={STATE_TONE[h.state]} data-testid="handoff-state">
              {STATE_LINE[h.state]}
            </Badge>
          </dd>
        </dl>
      </Panel>

      {h.state === 'pending_checkpoint' && <TransferBanner handoff={h} />}
      {accept.isSuccess && h.state === 'pending_checkpoint' && (
        <p role="status">Waiting for running work. The transfer completes by itself.</p>
      )}
      {notice && (
        <p role="alert" data-testid="control-changed" className="text-warning-ink">
          {notice} This offer was made against an earlier state, so it can no longer be accepted:
          decline it and ask for a new one.
        </p>
      )}
      {failure && (
        <p role="alert" className="text-danger-ink">
          That did not go through: {failure.message}
        </p>
      )}

      <div className="flex flex-wrap gap-2">
        {can.accept && (
          <Button
            variant="primary"
            disabled={accept.isPending}
            onClick={() => accept.mutate({ expectedGeneration: h.expectedGeneration })}
          >
            Accept
          </Button>
        )}
        {can.decline && (
          <Button disabled={decide.isPending} onClick={() => decide.mutate({ verb: 'decline' })}>
            Decline
          </Button>
        )}
        {can.cancel && (
          <Button disabled={decide.isPending} onClick={() => decide.mutate({ verb: 'cancel' })}>
            Cancel offer
          </Button>
        )}
        {can.return && (
          <Button disabled={decide.isPending} onClick={() => decide.mutate({ verb: 'return' })}>
            Return
          </Button>
        )}
        {can.revoke && (
          <Button disabled={decide.isPending} onClick={() => decide.mutate({ verb: 'revoke' })}>
            Take back
          </Button>
        )}
      </div>
    </article>
  );
}
