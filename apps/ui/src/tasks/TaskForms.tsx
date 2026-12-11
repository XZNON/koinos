import type { TaskDto } from '@koinos/contracts';
import { useState } from 'react';
import { Link } from 'react-router';
import { useTaskBoard, useTaskCommand } from '../api/tasks.js';
import { Badge, Button, Field, Input, Panel, Select, Textarea } from '../ui/index.js';
import { AssigneeSelect } from './NewTaskForm.js';
import { statusLabel, statusTone } from './task-view.js';

const enc = encodeURIComponent;
function Failure({ error }: { error: Error | null }) {
  return error ? (
    <p role="alert" className="text-xs text-danger-ink">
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
      <Button type="submit" disabled={!assigneeId || assign.isPending}>
        Assign
      </Button>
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
      <Button
        variant={action === 'accept' ? 'primary' : 'secondary'}
        disabled={run.isPending}
        onClick={() => run.mutate({})}
      >
        {label}
      </Button>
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
      <Field label="Summary">
        <Textarea value={summary} onChange={(e) => setSummary(e.target.value)} required />
      </Field>
      {task.kind === 'verify' && (
        <Field label="Outcome">
          <Select value={outcome} onChange={(e) => setOutcome(e.target.value)}>
            <option value="">No verdict</option>
            <option value="pass">Pass</option>
            <option value="fail">Fail</option>
          </Select>
        </Field>
      )}
      <Button type="submit" variant="primary" className="self-start" disabled={report.isPending}>
        Report result
      </Button>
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
      <Field label="Note">
        <Input value={note} onChange={(e) => setNote(e.target.value)} />
      </Field>
      <div className="flex gap-2">
        <Button
          variant="primary"
          disabled={decide.isPending}
          onClick={() => decide.mutate({ action: 'accept-result', note })}
        >
          Accept result
        </Button>
        <Button
          disabled={decide.isPending}
          onClick={() => decide.mutate({ action: 'request-revision', note })}
        >
          Request revision
        </Button>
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
    <Panel role="region" aria-label="Dependencies" className="flex flex-col gap-2 text-sm">
      <h2 className="font-semibold text-ink-strong">Depends on</h2>
      {task.dependencies.length === 0 ? (
        <p className="text-ink-muted">No dependencies.</p>
      ) : (
        <ul className="flex flex-col gap-1">
          {task.dependencies.map((d) => (
            <li key={d.id} className="flex items-center gap-2">
              <Link className="text-ink-strong underline underline-offset-2" to={`/tasks/${d.id}`}>
                {d.title}
              </Link>
              <Badge tone={statusTone(d.status)}>{statusLabel(d.status, null)}</Badge>
              {manage && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() =>
                    remove.mutate({ depId: d.id, controlGeneration: task.controlGeneration })
                  }
                >
                  Remove
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {task.children.length > 0 && (
        <>
          <h2 className="mt-2 font-semibold text-ink-strong">Delegated tasks</h2>
          <ul className="flex flex-col gap-1">
            {task.children.map((c) => (
              <li key={c.id} className="flex items-center gap-2">
                <Link
                  className="text-ink-strong underline underline-offset-2"
                  to={`/tasks/${c.id}`}
                >
                  {c.title}
                </Link>
                <Badge tone={statusTone(c.status)}>{statusLabel(c.status, null)}</Badge>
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
          <Field label="Add dependency">
            <Select value={pick} onChange={(e) => setPick(e.target.value)}>
              <option value="">Choose a task</option>
              {options.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.title}
                </option>
              ))}
            </Select>
          </Field>
          <Button type="submit" disabled={!pick || add.isPending}>
            Add
          </Button>
        </form>
      )}
      <Failure error={add.error ?? remove.error} />
    </Panel>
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
        <Button onClick={() => unlink.mutate({ controlGeneration: task.controlGeneration })}>
          Unlink Jira issue
        </Button>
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
      <Field label="Jira issue key">
        <Input value={key} placeholder="CKO-1" onChange={(e) => setKey(e.target.value)} />
      </Field>
      <Button type="submit" disabled={!key.trim() || link.isPending}>
        Link
      </Button>
      <Failure error={link.error} />
    </form>
  );
}
