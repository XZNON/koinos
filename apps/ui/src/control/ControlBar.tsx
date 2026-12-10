import type { HandoffDto, PrincipalRef } from '@koinos/contracts';
import { useState } from 'react';
import { Link } from 'react-router';
import { useHandoffCommand } from '../api/handoffs.js';
import { OfferDialog } from './OfferDialog.js';
import { TransferBanner } from './TransferBanner.js';
import { controlBarView, type ControlAction } from './control-bar.js';
import { controlChangedNotice } from './stale-generation.js';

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

const button = 'rounded border border-gray-400 px-2 py-0.5 text-xs disabled:opacity-50';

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
    <div data-testid="control-bar" className="border-b border-gray-200 px-4 py-1 text-xs">
      <div className="flex flex-wrap items-center gap-2">
        <span data-testid="control-bar-text">{view.text}</span>
        {view.actions.map((action) =>
          action.kind === 'review' && h ? (
            <Link key={action.kind} className="underline" to={`/handoffs/${h.id}`}>
              {action.label}
            </Link>
          ) : (
            <button
              key={action.kind}
              type="button"
              className={button}
              disabled={decide.isPending}
              onClick={() => run(action)}
            >
              {action.label}
            </button>
          ),
        )}
      </div>
      {notice && (
        <p role="alert" data-testid="control-changed" className="text-amber-800">
          {notice}
        </p>
      )}
      {decide.isError && !notice && (
        <p role="alert" className="text-red-700">
          That did not go through: {decide.error.message}
        </p>
      )}
      {h?.state === 'pending_checkpoint' && <TransferBanner handoff={h} />}
      {offering && <OfferDialog target={target} onClose={() => setOffering(false)} />}
    </div>
  );
}
