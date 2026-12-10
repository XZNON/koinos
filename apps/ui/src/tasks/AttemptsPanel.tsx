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
import { externalAttemptLabel, lateResultLabel } from './lease.js';
import { AssignForm, SimpleAction } from './TaskForms.js';

const enc = encodeURIComponent;
const button = 'rounded border border-gray-400 px-2 py-1 text-sm disabled:opacity-50';

function Failure({ error }: { error: Error | null }) {
  return error ? (
    <p role="alert" className="text-xs text-red-700">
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
      <label className="flex flex-col text-xs">
        Direction for the next attempt (optional)
        <textarea
          className="rounded border border-gray-300 p-1 text-sm"
          maxLength={2000}
          value={direction}
          onChange={(e) => setDirection(e.target.value)}
        />
      </label>
      <button type="submit" className={`${button} self-start`} disabled={restart.isPending}>
        Restart
      </button>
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
      <label className="flex flex-col text-xs">
        Your reply
        <textarea
          className="rounded border border-gray-300 p-1 text-sm"
          value={text}
          onChange={(e) => setText(e.target.value)}
          required
        />
      </label>
      <button type="submit" className={`${button} self-start`} disabled={post.isPending}>
        Reply
      </button>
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
      className="rounded border border-gray-200 p-2"
    >
      <div className="flex items-center gap-2">
        <span className="font-medium">Attempt {attempt.attemptNo}</span>
        <span data-testid="attempt-state">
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
        </span>
        {actions.stop && (
          <button
            type="button"
            className={button}
            disabled={stop.isPending}
            onClick={() => stop.mutate(attempt.attemptNo)}
          >
            Stop
          </button>
        )}
      </div>
      {note && <p className="text-xs text-gray-600">{note}</p>}
      {external && attempt.state === 'ended' && attempt.outcome === 'fenced' && (
        <p className="text-xs text-gray-600">Output after the fence is kept as evidence only.</p>
      )}
      {lines.length > 0 && (
        <ul
          className="text-xs text-gray-700"
          aria-label={`Checkpoint of attempt ${attempt.attemptNo}`}
        >
          {lines.map((l) => (
            <li key={l}>{l}</li>
          ))}
        </ul>
      )}
      {attempt.lateResults.map((late) => (
        <details
          key={`${late.at}-${late.source}`}
          data-testid="late-result"
          className="mt-1 text-xs"
        >
          <summary>{lateResultLabel(attempt.attemptNo)}</summary>
          <p className="text-gray-500">Agent-authored; never the task's result.</p>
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
    <section aria-label="Attempts" className="flex flex-col gap-2">
      {recovery && (
        <div role="status" data-testid="recovering-banner" className="rounded bg-yellow-100 p-2">
          <p className="font-medium">{recovery.title}</p>
          {recovery.actions.restart && <RestartForm task={task} />}
          {recovery.actions.reassign && <AssignForm task={task} />}
          {recovery.actions.fail && <SimpleAction task={task} action="fail" label="Mark failed" />}
        </div>
      )}
      {input && (
        <div role="status" data-testid="input-banner" className="rounded bg-yellow-100 p-2">
          <p>{input.text}</p>
          {input.canReply && input.threadRootId && (
            <InputReply task={task} threadRootId={input.threadRootId} />
          )}
        </div>
      )}
      {task.attempts.length > 0 && (
        <>
          <h2 className="font-medium">Attempts</h2>
          <ul className="flex flex-col gap-2">
            {[...task.attempts].reverse().map((a) => (
              <AttemptRow key={a.attemptNo} task={task} attempt={a} />
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
