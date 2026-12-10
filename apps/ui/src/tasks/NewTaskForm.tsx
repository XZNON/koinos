import type { PrincipalRef } from '@koinos/contracts';
import { useState } from 'react';
import { useRoomDetail } from '../api/places.js';
import { useTaskCommand } from '../api/tasks.js';
import { attribute } from '../lib/attribution.js';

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
    <label className="flex flex-col text-xs">
      {label}
      <select
        className="rounded border border-gray-300 p-1 text-sm"
        value={value}
        onChange={(e) => onChange(e.target.value)}
      >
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
      </select>
    </label>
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
      className="flex flex-col gap-2 border-b border-gray-200 p-3 text-sm"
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
      <label className="flex flex-col text-xs">
        Title
        <input
          className="rounded border border-gray-300 p-1 text-sm"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          required
        />
      </label>
      <label className="flex flex-col text-xs">
        Brief
        <textarea
          className="rounded border border-gray-300 p-1 text-sm"
          value={brief}
          onChange={(e) => setBrief(e.target.value)}
          required
        />
      </label>
      <label className="flex flex-col text-xs">
        Expected result
        <input
          className="rounded border border-gray-300 p-1 text-sm"
          value={expectedResult}
          onChange={(e) => setExpectedResult(e.target.value)}
          required
        />
      </label>
      <label className="flex flex-col text-xs">
        Kind
        <select
          className="rounded border border-gray-300 p-1 text-sm"
          value={kind}
          onChange={(e) => setKind(e.target.value === 'verify' ? 'verify' : 'work')}
        >
          <option value="work">Work</option>
          <option value="verify">Verify</option>
        </select>
      </label>
      <AssigneeSelect roomId={roomId} value={assigneeId} onChange={setAssigneeId} />
      {create.isError && (
        <p role="alert" className="text-red-700">
          {create.error.message}
        </p>
      )}
      <button
        type="submit"
        disabled={create.isPending}
        className="self-start rounded bg-gray-900 px-3 py-1 text-white"
      >
        Create task
      </button>
    </form>
  );
}
