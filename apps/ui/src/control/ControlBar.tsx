import type { HandoffDto, PrincipalRef } from '@koinos/contracts';
import { Crown } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { useHandoffCommand } from '../api/handoffs.js';
import { OfferDialog } from './OfferDialog.js';
import { TransferBanner } from './TransferBanner.js';
import { controlBarView, type ControlAction } from './control-bar.js';
import { controlChangedNotice } from './stale-generation.js';
import { Button } from '../ui/index.js';

/** What the bar takes from a `RoomDto` or `TaskDto`: server fields only. */
export interface ControlTarget {
  kind: 'room' | 'task';
  id: string;
  roomId: string;
  controller: PrincipalRef | null;
  controlGeneration: number;
  ownershipGeneration: number;
  offerControl: boolean;
  openHandoff?: HandoffDto | undefined;
}

/**
 * The control bar of a room header or the Task page (10 §4.5). Its text and buttons come from
 * `controlBarView`, which reads only server fields; a command that meets a stale generation shows
 * "Control changed" and the page reloads.
 */
export function ControlBar({ target }: { target: ControlTarget }) {
  const [offering, setOffering] = useState(false);
  const view = controlBarView(target);
  const h = target.openHandoff;
  const decide = useHandoffCommand<{ verb: 'cancel' | 'return' | 'revoke' }>((api, key, input) =>
    api.decide(h?.id ?? '', input.verb, key),
  );
  const notice = controlChangedNotice(decide.error);

  const run = (action: ControlAction) => {
    if (action.kind === 'offer') setOffering(true);
    else if (action.kind !== 'review') decide.mutate({ verb: action.kind });
  };

  return (
    <div
      data-testid="control-bar"
      className="control-bar border-b border-line bg-surface px-4 py-2 text-xs text-ink"
    >
      <div className="flex flex-wrap items-center gap-2">
        <Crown
          aria-hidden
          className="text-accent-ink"
          size={15}
          strokeWidth={1.5}
          absoluteStrokeWidth
        />
        <span data-testid="control-bar-text" className="font-medium text-ink-strong">
          {view.text}
        </span>
        {view.actions.map((action) =>
          action.kind === 'review' && h ? (
            <Link
              key={action.kind}
              className="font-medium text-accent-ink underline underline-offset-2"
              to={`/handoffs/${h.id}`}
            >
              {action.label}
            </Link>
          ) : (
            <Button
              key={action.kind}
              size="sm"
              disabled={decide.isPending}
              onClick={() => run(action)}
            >
              {action.label}
            </Button>
          ),
        )}
      </div>
      {notice && (
        <p role="alert" data-testid="control-changed" className="mt-1 text-warning-ink">
          {notice}
        </p>
      )}
      {decide.isError && !notice && (
        <p role="alert" className="mt-1 text-danger-ink">
          That did not go through: {decide.error.message}
        </p>
      )}
      {h?.state === 'pending_checkpoint' && <TransferBanner handoff={h} />}
      {offering && <OfferDialog target={target} onClose={() => setOffering(false)} />}
    </div>
  );
}
