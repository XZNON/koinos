import type { AttemptDto, TaskDto } from '@koinos/contracts';
import { useState } from 'react';
import { usePostChatMessage } from '../api/chat-queries.js';
import { useStopAttempt, useTaskCommand } from '../api/tasks.js';
import {
  attemptActions,
  attemptLabel,
  attemptNote,
  checkpointLines,
  recoveryBanner,
  waitingInputBanner,
} from './attempt-view.js';
import { Badge, Button, Field, Textarea } from '../ui/index.js';
import { Callout } from './Callout.js';
import { externalAttemptLabel, lateResultLabel } from './lease.js';
import { AssignForm, SimpleAction } from './TaskForms.js';

const enc = encodeURIComponent;

function Failure({ error }: { error: Error | null }) {
  return error ? (
    <p role="alert" className="text-xs text-danger-ink">
      {error.message}
    </p>
  ) : null;
}

/** Restart (06 `POST /tasks/:id/restart` G) with an optional direction for the next attempt's notes. */
export function RestartForm({ task }: { task: TaskDto }) {
  const [direction, setDirection] = useState('');
  const restart = useTaskCommand((api, commandKey, body) =>
    api.post(`/tasks/${enc(task.id)}/restart`, { commandKey, ...body }),
  );
  return (
    <form
      aria-label="Restart"
      className="flex flex-col gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        const d = direction.trim();
        restart.mutate({
          controlGeneration: task.controlGeneration,
          ...(d ? { direction: d } : {}),
        });
      }}
    >
      <Field label="Direction for the next attempt (optional)">
        <Textarea
          maxLength={2000}
          value={direction}
          onChange={(e) => setDirection(e.target.value)}
        />
      </Field>
      <Button type="submit" variant="primary" className="self-start" disabled={restart.isPending}>
        Restart
      </Button>
      <Failure error={restart.error} />
    </form>
  );
}

/** The reply to a `request_input` question: posts in the question's thread with no other routing (R3). */
function InputReply({ task, threadRootId }: { task: TaskDto; threadRootId: string }) {
  const [text, setText] = useState('');
  const post = usePostChatMessage(task.roomId);
  return (
    <form
      aria-label="Reply to the question"
      className="flex flex-col gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (text.trim()) {
          post.mutate(
            { body: text, addressedIds: [], threadRootId },
            { onSuccess: () => setText('') },
          );
        }
      }}
    >
      <Field label="Your reply">
        <Textarea value={text} onChange={(e) => setText(e.target.value)} required />
      </Field>
      <Button type="submit" variant="primary" className="self-start" disabled={post.isPending}>
        Reply
      </Button>
      <Failure error={post.error} />
    </form>
  );
}

function AttemptRow({ task, attempt }: { task: TaskDto; attempt: AttemptDto }) {
  const stop = useStopAttempt(task.id);
  const actions = attemptActions(task, attempt);
  const external = attempt.executorKind === 'external';
  const note = external ? null : attemptNote(attempt, task.attempts);
  const lines = checkpointLines(attempt.checkpoint);
  return (
    <li
      data-testid="attempt-row"
      data-attempt={attempt.attemptNo}
      data-state={attempt.state}
      className="relative flex flex-col gap-1 pb-3 pl-5 before:absolute before:top-2 before:left-0 before:size-2 before:rounded-full before:bg-accent after:absolute after:top-5 after:bottom-0 after:left-[3px] after:w-px after:bg-line last:pb-0 last:after:hidden"
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium text-ink-strong">Attempt {attempt.attemptNo}</span>
        <Badge data-testid="attempt-state">
          {external
            ? externalAttemptLabel(
                attempt,
                {
                  agent: task.assignee?.displayName ?? 'An agent',
                  person: task.assignee?.actsFor?.displayName ?? task.owner.displayName,
                },
                new Date(),
              )
            : attemptLabel(attempt)}
        </Badge>
        {actions.stop && (
          <Button
            size="sm"
            disabled={stop.isPending}
            onClick={() => stop.mutate(attempt.attemptNo)}
          >
            Stop
          </Button>
        )}
      </div>
      {note && <p className="text-xs text-ink-muted">{note}</p>}
      {external && attempt.state === 'ended' && attempt.outcome === 'fenced' && (
        <p className="text-xs text-ink-muted">Output after the fence is kept as evidence only.</p>
      )}
      {lines.length > 0 && (
        <ul className="text-xs text-ink" aria-label={`Checkpoint of attempt ${attempt.attemptNo}`}>
          {lines.map((l) => (
            <li key={l}>{l}</li>
          ))}
        </ul>
      )}
      {attempt.lateResults.map((late) => (
        <details
          key={`${late.at}-${late.source}`}
          data-testid="late-result"
          className="mt-1 rounded-control bg-warning-soft p-2 text-xs text-warning-ink"
        >
          <summary className="cursor-pointer font-medium">
            {lateResultLabel(attempt.attemptNo)}
          </summary>
          <p className="text-ink-muted">Agent-authored; never the task's result.</p>
          <pre className="whitespace-pre-wrap">{late.text}</pre>
        </details>
      ))}
      <Failure error={stop.error} />
    </li>
  );
}

/** The Task page's attempts (10 §2) with the recovering and input banners. Every button follows `viewerCan`. */
export function AttemptsPanel({ task }: { task: TaskDto }) {
  const recovery = recoveryBanner(task);
  const input = waitingInputBanner(task);
  return (
    <section aria-label="Attempts" className="flex flex-col gap-3 text-sm empty:hidden">
      {recovery && (
        <Callout tone="warning" role="status" data-testid="recovering-banner">
          <p className="font-medium">{recovery.title}</p>
          {recovery.actions.restart && <RestartForm task={task} />}
          {recovery.actions.reassign && <AssignForm task={task} />}
          {recovery.actions.fail && <SimpleAction task={task} action="fail" label="Mark failed" />}
        </Callout>
      )}
      {input && (
        <Callout tone="info" role="status" data-testid="input-banner">
          <p>{input.text}</p>
          {input.canReply && input.threadRootId && (
            <InputReply task={task} threadRootId={input.threadRootId} />
          )}
        </Callout>
      )}
      {task.attempts.length > 0 && (
        <>
          <h2 className="font-semibold text-ink-strong">Attempts</h2>
          <ul className="flex flex-col">
            {[...task.attempts].reverse().map((a) => (
              <AttemptRow key={a.attemptNo} task={task} attempt={a} />
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
