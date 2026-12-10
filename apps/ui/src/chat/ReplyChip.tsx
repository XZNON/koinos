import type { ReplyRequestDto } from '@koinos/contracts';
import { useRunViewer, useStopRun } from '../api/tasks.js';
import { useReplyRequestAction } from '../api/chat-queries.js';
import { chipFor } from './reply-state.js';

/** One chip per addressed agent on the originating message (10 §4.2). */
export function ReplyChip({
  request,
  viewerId,
  answerId,
}: {
  request: ReplyRequestDto;
  viewerId: string;
  /** The agent's answer attached under the question, when there is one. */
  answerId?: string;
}) {
  const chip = chipFor(request, viewerId);
  const cancel = useReplyRequestAction(request.roomId, 'cancel');
  const retry = useReplyRequestAction(request.roomId, 'retry');
  const stop = useStopRun();
  const viewer = useRunViewer(request.state === 'running' ? request.runId : null);
  const failed = cancel.error ?? retry.error ?? stop.error;
  const label =
    chip.linksToAnswer && answerId ? (
      <a href={`#message-${answerId}`} className="underline">
        {chip.label}
      </a>
    ) : (
      chip.label
    );
  return (
    <span
      data-testid="reply-chip"
      data-state={request.state}
      className="inline-flex items-center gap-2 rounded-full bg-gray-100 px-2 py-0.5 text-xs text-gray-700"
    >
      <span>
        {request.agent.displayName}: {label}
      </span>
      {chip.actions.includes('cancel') && (
        <button
          type="button"
          className="underline disabled:opacity-50"
          disabled={cancel.isPending}
          onClick={() => cancel.mutate(request.id)}
        >
          Cancel
        </button>
      )}
      {chip.actions.includes('retry') && (
        <button
          type="button"
          className="underline disabled:opacity-50"
          disabled={retry.isPending}
          onClick={() => retry.mutate(request.id)}
        >
          Retry
        </button>
      )}
      {request.state === 'running' && request.runId && viewer.data?.stop && (
        <button
          type="button"
          className="underline disabled:opacity-50"
          disabled={stop.isPending}
          onClick={() => stop.mutate(request.runId!)}
        >
          Stop
        </button>
      )}
      {failed && (
        <span role="alert" className="text-red-700">
          {failed.message}
        </span>
      )}
    </span>
  );
}
