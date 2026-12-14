import type { ReplyRequestDto } from '@koinos/contracts';
import { useRunViewer, useStopRun } from '../api/tasks.js';
import { useReplyRequestAction } from '../api/chat-queries.js';
import { Badge, Button, type Tone } from '../ui/index.js';
import { IdName } from '../identity/index.js';
import { chipFor } from './reply-state.js';

/** Tone per state: the label stays the cue, the colour only backs it up. */
function toneFor(request: ReplyRequestDto): Tone {
  if (request.state === 'running') return request.pausedProvider ? 'warning' : 'accent';
  if (request.state === 'queued') return request.resumeAt ? 'warning' : 'neutral';
  if (request.state === 'answered') return 'success';
  if (request.state === 'declined') return 'warning';
  if (request.state === 'failed') return request.modelAccessOff ? 'warning' : 'danger';
  return 'neutral';
}

const CHIP_BUTTON = 'h-5 rounded-full px-1.5 text-xs font-medium underline';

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
  const answering = request.state === 'running' && !request.pausedProvider;
  const label =
    chip.linksToAnswer && answerId ? (
      <a href={`#message-${answerId}`} className="underline">
        {chip.label}
      </a>
    ) : (
      chip.label
    );
  return (
    <Badge
      data-testid="reply-chip"
      data-state={request.state}
      tone={toneFor(request)}
      className="gap-1.5 py-1 pr-2.5 pl-2.5"
    >
      {answering && (
        <span
          aria-hidden
          style={{ animationTimingFunction: 'linear' }}
          className="size-1.5 rounded-full bg-accent motion-safe:animate-pulse"
        />
      )}
      <span>
        <IdName id={request.agent.id} kind={request.agent.kind} tag>
          {request.agent.displayName}
        </IdName>
        : {label}
      </span>
      {chip.actions.includes('cancel') && (
        <Button
          variant="ghost"
          size="sm"
          className={CHIP_BUTTON}
          disabled={cancel.isPending}
          onClick={() => cancel.mutate(request.id)}
        >
          Cancel
        </Button>
      )}
      {chip.actions.includes('retry') && (
        <Button
          variant="ghost"
          size="sm"
          className={CHIP_BUTTON}
          disabled={retry.isPending}
          onClick={() => retry.mutate(request.id)}
        >
          Retry
        </Button>
      )}
      {request.state === 'running' && request.runId && viewer.data?.stop && (
        <Button
          variant="ghost"
          size="sm"
          className={CHIP_BUTTON}
          disabled={stop.isPending}
          onClick={() => stop.mutate(request.runId!)}
        >
          Stop
        </Button>
      )}
      {failed && (
        <span role="alert" className="text-danger-ink">
          {failed.message}
        </span>
      )}
    </Badge>
  );
}
