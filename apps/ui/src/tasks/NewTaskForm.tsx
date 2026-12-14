import type { PrincipalRef } from '@koinos/contracts';
import { useState } from 'react';
import { useRoomDetail } from '../api/places.js';
import { useTaskCommand } from '../api/tasks.js';
import { attribute } from '../lib/attribution.js';
import { Button, Card, Field, Input, Select, Textarea } from '../ui/index.js';

/** Room members who can hold a task: those with direct access (the server checks again). */
export function useAssignees(roomId: string): PrincipalRef[] {
  const room = useRoomDetail(roomId);
  return (room.data?.members ?? []).filter((m) => m.access === 'direct').map((m) => m.principal);
}

/** The value of the "New helper…" choice in the create picker (10 section 4.7, S16). */
export const NEW_HELPER = '__new_helper__';

export function AssigneeSelect({
  roomId,
  value,
  onChange,
  label = 'Assignee',
  allowNewHelper = false,
}: {
  roomId: string;
  value: string;
  onChange: (id: string) => void;
  label?: string;
  /** Only the create picker, and not in a Home. */
  allowNewHelper?: boolean;
}) {
  const room = useRoomDetail(roomId);
  const offerHelper = allowNewHelper && room.data !== undefined && room.data.kind !== 'home';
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
        {offerHelper && <option value={NEW_HELPER}>New helper…</option>}
      </Select>
    </Field>
  );
}

/** Create a task in the room (06 `POST /rooms/:id/tasks` G); shown only when the server says so. */
export function NewTaskForm({
  roomId,
  controlGeneration,
  onDone,
  onCancel,
}: {
  roomId: string;
  controlGeneration: number;
  /** Called after the task was created; the panel closes the form. */
  onDone?: () => void;
  onCancel?: () => void;
}) {
  const [title, setTitle] = useState('');
  const [brief, setBrief] = useState('');
  const [expectedResult, setExpectedResult] = useState('');
  const [kind, setKind] = useState<'work' | 'verify'>('work');
  const [assigneeId, setAssigneeId] = useState('');
  const [helperName, setHelperName] = useState('');
  const [helperDuty, setHelperDuty] = useState('');
  const newHelper = assigneeId === NEW_HELPER;
  const create = useTaskCommand((api, commandKey, input) =>
    api.post(`/rooms/${encodeURIComponent(roomId)}/tasks`, { commandKey, ...input }),
  );

  return (
    <Card className="m-3 p-4">
      <form
        aria-label="New task"
        className="flex flex-col gap-3 text-sm"
        onSubmit={(e) => {
          e.preventDefault();
          create.mutate(
            {
              controlGeneration,
              kind,
              title,
              brief,
              expectedResult,
              ...(newHelper
                ? { helper: { name: helperName, duty: helperDuty } }
                : assigneeId
                  ? { assigneeId }
                  : {}),
            },
            {
              onSuccess: () => {
                setTitle('');
                setBrief('');
                setExpectedResult('');
                setAssigneeId('');
                setHelperName('');
                setHelperDuty('');
                onDone?.();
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
        <AssigneeSelect
          roomId={roomId}
          value={assigneeId}
          onChange={setAssigneeId}
          allowNewHelper
        />
        {newHelper && (
          <>
            <Field label="Helper name">
              <Input
                value={helperName}
                maxLength={40}
                onChange={(e) => setHelperName(e.target.value)}
                required
              />
            </Field>
            <Field label="What should this helper do?">
              <Textarea
                value={helperDuty}
                maxLength={2000}
                onChange={(e) => setHelperDuty(e.target.value)}
                required
              />
            </Field>
          </>
        )}
        {create.isError && (
          <p role="alert" className="text-danger-ink">
            {create.error.message}
          </p>
        )}
        <div className="flex gap-2">
          <Button type="submit" variant="primary" disabled={create.isPending}>
            Create task
          </Button>
          {onCancel && (
            <Button variant="ghost" onClick={onCancel}>
              Cancel
            </Button>
          )}
        </div>
      </form>
    </Card>
  );
}
