import type { TaskDto } from '@koinos/contracts';
import { useState } from 'react';
import { Link } from 'react-router';
import { useTaskBoard, useTaskCommand } from '../api/tasks.js';
import { AssigneeSelect } from './NewTaskForm.js';
import { statusLabel } from './task-view.js';

const enc = encodeURIComponent;
const input = 'rounded border border-gray-300 p-1 text-sm';
const button = 'rounded border border-gray-400 px-2 py-1 text-sm disabled:opacity-50';

function Failure({ error }: { error: Error | null }) {
  return error ? (
    <p role="alert" className="text-xs text-red-700">
      {error.message}
    </p>
  ) : null;
}

/** Assign or reassign (06 `POST /tasks/:id/assign` G); the parent shows it only when `manage`. */
export function AssignForm({ task }: { task: TaskDto }) {
  const [assigneeId, setAssigneeId] = useState('');
  const assign = useTaskCommand((api, commandKey, body) =>
    api.post(`/tasks/${enc(task.id)}/assign`, { commandKey, ...body }),
  );
  return (
    <form
      aria-label="Assign"
      className="flex items-end gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (assigneeId) assign.mutate({ controlGeneration: task.controlGeneration, assigneeId });
      }}
    >
      <AssigneeSelect roomId={task.roomId} value={assigneeId} onChange={setAssigneeId} />
      <button type="submit" className={button} disabled={!assigneeId || assign.isPending}>
        Assign
      </button>
      <Failure error={assign.error} />
    </form>
  );
}

/** Accept, decline, cancel, fail: one POST with only a commandKey. */
export function SimpleAction({
  task,
  action,
  label,
}: {
  task: TaskDto;
  action: 'accept' | 'decline' | 'cancel' | 'fail';
  label: string;
}) {
  const run = useTaskCommand((api, commandKey) =>
    api.post(`/tasks/${enc(task.id)}/${action}`, { commandKey }),
  );
  return (
    <span>
      <button
        type="button"
        className={button}
        disabled={run.isPending}
        onClick={() => run.mutate({})}
      >
        {label}
      </button>
      <Failure error={run.error} />
    </span>
  );
}

/** A person assignee's report (06 `POST /tasks/:id/report`). */
export function ReportForm({ task }: { task: TaskDto }) {
  const [summary, setSummary] = useState('');
  const [outcome, setOutcome] = useState('');
  const report = useTaskCommand((api, commandKey, body) =>
    api.post(`/tasks/${enc(task.id)}/report`, { commandKey, ...body }),
  );
  return (
    <form
      aria-label="Report"
      className="flex flex-col gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        report.mutate({ summary, ...(outcome ? { outcome } : {}) });
      }}
    >
      <label className="flex flex-col text-xs">
        Summary
        <textarea
          className={input}
          value={summary}
          onChange={(e) => setSummary(e.target.value)}
          required
        />
      </label>
      {task.kind === 'verify' && (
        <label className="flex flex-col text-xs">
          Outcome
          <select className={input} value={outcome} onChange={(e) => setOutcome(e.target.value)}>
            <option value="">No verdict</option>
            <option value="pass">Pass</option>
            <option value="fail">Fail</option>
          </select>
        </label>
      )}
      <button type="submit" className={`${button} self-start`} disabled={report.isPending}>
        Report result
      </button>
      <Failure error={report.error} />
    </form>
  );
}

/** The reviewer's decision (06 `accept-result`, `request-revision`). */
export function ReviewActions({ task }: { task: TaskDto }) {
  const [note, setNote] = useState('');
  const decide = useTaskCommand((api, commandKey, body) =>
    api.post(`/tasks/${enc(task.id)}/${String(body.action)}`, {
      commandKey,
      ...(body.note ? { note: body.note } : {}),
    }),
  );
  return (
    <div className="flex flex-col gap-2">
      <label className="flex flex-col text-xs">
        Note
        <input className={input} value={note} onChange={(e) => setNote(e.target.value)} />
      </label>
      <div className="flex gap-2">
        <button
          type="button"
          className={button}
          disabled={decide.isPending}
          onClick={() => decide.mutate({ action: 'accept-result', note })}
        >
          Accept result
        </button>
        <button
          type="button"
          className={button}
          disabled={decide.isPending}
          onClick={() => decide.mutate({ action: 'request-revision', note })}
        >
          Request revision
        </button>
      </div>
      <Failure error={decide.error} />
    </div>
  );
}

/** Dependencies and children; the owner or lead (`manage`) may add and remove dependencies. */
export function DependencyList({ task, manage }: { task: TaskDto; manage: boolean }) {
  const board = useTaskBoard(task.roomId);
  const [pick, setPick] = useState('');
  const add = useTaskCommand((api, commandKey, body) =>
    api.post(`/tasks/${enc(task.id)}/dependencies`, { commandKey, ...body }),
  );
  const remove = useTaskCommand((api, commandKey, body) =>
    api.remove(`/tasks/${enc(task.id)}/dependencies/${enc(String(body.depId))}`, {
      commandKey,
      controlGeneration: body.controlGeneration,
    }),
  );
  const linked = new Set(task.dependencies.map((d) => d.id));
  const options = (board.data?.items ?? []).filter((t) => t.id !== task.id && !linked.has(t.id));
  return (
    <section aria-label="Dependencies" className="flex flex-col gap-1 text-sm">
      <h2 className="font-medium">Depends on</h2>
      {task.dependencies.length === 0 ? (
        <p className="text-gray-600">No dependencies.</p>
      ) : (
        <ul>
          {task.dependencies.map((d) => (
            <li key={d.id} className="flex items-center gap-2">
              <Link className="underline" to={`/tasks/${d.id}`}>
                {d.title}
              </Link>
              <span className="text-xs text-gray-600">{statusLabel(d.status, null)}</span>
              {manage && (
                <button
                  type="button"
                  className="text-xs underline"
                  onClick={() =>
                    remove.mutate({ depId: d.id, controlGeneration: task.controlGeneration })
                  }
                >
                  Remove
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {task.children.length > 0 && (
        <>
          <h2 className="mt-2 font-medium">Delegated tasks</h2>
          <ul>
            {task.children.map((c) => (
              <li key={c.id}>
                <Link className="underline" to={`/tasks/${c.id}`}>
                  {c.title}
                </Link>{' '}
                <span className="text-xs text-gray-600">{statusLabel(c.status, null)}</span>
              </li>
            ))}
          </ul>
        </>
      )}
      {manage && options.length > 0 && (
        <form
          aria-label="Add dependency"
          className="flex items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (pick)
              add.mutate(
                { controlGeneration: task.controlGeneration, dependsOnTaskId: pick },
                { onSuccess: () => setPick('') },
              );
          }}
        >
          <label className="flex flex-col text-xs">
            Add dependency
            <select className={input} value={pick} onChange={(e) => setPick(e.target.value)}>
              <option value="">Choose a task</option>
              {options.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.title}
                </option>
              ))}
            </select>
          </label>
          <button type="submit" className={button} disabled={!pick || add.isPending}>
            Add
          </button>
        </form>
      )}
      <Failure error={add.error ?? remove.error} />
    </section>
  );
}

/** Link or unlink the Jira issue (06 `jira-link` G); shown only when `manage`. */
export function JiraLinkForm({ task }: { task: TaskDto }) {
  const [key, setKey] = useState('');
  const link = useTaskCommand((api, commandKey, body) =>
    api.post(`/tasks/${enc(task.id)}/jira-link`, { commandKey, ...body }),
  );
  const unlink = useTaskCommand((api, commandKey, body) =>
    api.remove(`/tasks/${enc(task.id)}/jira-link`, { commandKey, ...body }),
  );
  if (task.jiraIssueKey) {
    return (
      <div>
        <button
          type="button"
          className={button}
          onClick={() => unlink.mutate({ controlGeneration: task.controlGeneration })}
        >
          Unlink Jira issue
        </button>
        <Failure error={unlink.error} />
      </div>
    );
  }
  return (
    <form
      aria-label="Link Jira issue"
      className="flex items-end gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        link.mutate({ controlGeneration: task.controlGeneration, issueKey: key.trim() });
      }}
    >
      <label className="flex flex-col text-xs">
        Jira issue key
        <input
          className={input}
          value={key}
          placeholder="CKO-1"
          onChange={(e) => setKey(e.target.value)}
        />
      </label>
      <button type="submit" className={button} disabled={!key.trim() || link.isPending}>
        Link
      </button>
      <Failure error={link.error} />
    </form>
  );
}
