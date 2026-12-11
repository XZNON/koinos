import type { PrincipalRef } from '@koinos/contracts';
import { useState } from 'react';
import { useRoomDetail } from '../api/places.js';
import { useTaskCommand } from '../api/tasks.js';
import { attribute } from '../lib/attribution.js';
import { Button, Field, Input, Select, Textarea } from '../ui/index.js';

/** Room members who can hold a task: those with direct access (the server checks again). */
export function useAssignees(roomId: string): PrincipalRef[] {
  const room = useRoomDetail(roomId);
  return (room.data?.members ?? []).filter((m) => m.access === 'direct').map((m) => m.principal);
}

export function AssigneeSelect({
  roomId,
  value,
  onChange,
  label = 'Assignee',
}: {
  roomId: string;
  value: string;
  onChange: (id: string) => void;
  label?: string;
}) {
  const people = useAssignees(roomId);
  return (
    <Field label={label}>
      <Select value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">Nobody yet</option>
        {people.map((p) => {
          const who = attribute(p);
          return (
            <option key={p.id} value={p.id}>
              {who.name}
              {who.labels.length > 0 ? ` (${who.labels.join(', ')})` : ''}
            </option>
          );
        })}
      </Select>
    </Field>
  );
}

/** Create a task in the room (06 `POST /rooms/:id/tasks` G); shown only when the server says so. */
export function NewTaskForm({
  roomId,
  controlGeneration,
}: {
  roomId: string;
  controlGeneration: number;
}) {
  const [title, setTitle] = useState('');
  const [brief, setBrief] = useState('');
  const [expectedResult, setExpectedResult] = useState('');
  const [kind, setKind] = useState<'work' | 'verify'>('work');
  const [assigneeId, setAssigneeId] = useState('');
  const create = useTaskCommand((api, commandKey, input) =>
    api.post(`/rooms/${encodeURIComponent(roomId)}/tasks`, { commandKey, ...input }),
  );

  return (
    <form
      aria-label="New task"
      className="flex flex-col gap-3 border-b border-line p-3 text-sm"
      onSubmit={(e) => {
        e.preventDefault();
        create.mutate(
          {
            controlGeneration,
            kind,
            title,
            brief,
            expectedResult,
            ...(assigneeId ? { assigneeId } : {}),
          },
          {
            onSuccess: () => {
              setTitle('');
              setBrief('');
              setExpectedResult('');
              setAssigneeId('');
            },
          },
        );
      }}
    >
      <Field label="Title">
        <Input value={title} onChange={(e) => setTitle(e.target.value)} required />
      </Field>
      <Field label="Brief">
        <Textarea value={brief} onChange={(e) => setBrief(e.target.value)} required />
      </Field>
      <Field label="Expected result">
        <Input
          value={expectedResult}
          onChange={(e) => setExpectedResult(e.target.value)}
          required
        />
      </Field>
      <Field label="Kind">
        <Select
          value={kind}
          onChange={(e) => setKind(e.target.value === 'verify' ? 'verify' : 'work')}
        >
          <option value="work">Work</option>
          <option value="verify">Verify</option>
        </Select>
      </Field>
      <AssigneeSelect roomId={roomId} value={assigneeId} onChange={setAssigneeId} />
      {create.isError && (
        <p role="alert" className="text-danger-ink">
          {create.error.message}
        </p>
      )}
      <Button type="submit" variant="primary" className="self-start" disabled={create.isPending}>
        Create task
      </Button>
    </form>
  );
}
