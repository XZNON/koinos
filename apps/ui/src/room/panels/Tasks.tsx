import { ListChecks, Plus } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { isNotFound } from '../../api/client.js';
import { useTaskBoard } from '../../api/tasks.js';
import { attribute } from '../../lib/attribution.js';
import { NewTaskForm } from '../../tasks/NewTaskForm.js';
import { boardColumns, statusLabel, statusTone } from '../../tasks/task-view.js';
import { formState } from './form-state.js';
import { Avatar, Badge, Button, Card, EmptyState } from '../../ui/index.js';

/** Room · tasks (10 §2): the board by status; anyone who may create sees the New task form. */
export function Tasks({ roomId }: { roomId: string }) {
  const board = useTaskBoard(roomId);
  const [creating, setCreating] = useState(false);
  if (isNotFound(board.error)) return <p className="p-3 text-sm">Not found or no access</p>;
  if (!board.data) return <p className="p-3 text-sm text-ink-muted">Loading…</p>;
  const columns = boardColumns(board.data.items);
  const newTask =
    board.data.canCreate && !creating ? (
      <Button variant="secondary" size="sm" onClick={() => setCreating(true)}>
        <Plus aria-hidden size={16} strokeWidth={2} absoluteStrokeWidth />
        New task
      </Button>
    ) : null;

  return (
    <div data-tour="task-board">
      {creating && (
        <div hidden={!board.data.canCreate}>
          <NewTaskForm
            roomId={roomId}
            controlGeneration={board.data.controlGeneration}
            onDone={() => setCreating(false)}
            onCancel={() => setCreating(false)}
          />
        </div>
      )}
      {formState(creating, board.data.canCreate) === 'kept' && (
        <p role="status" className="m-3 text-xs text-ink-muted">
          Your task is kept until you control the room again.
        </p>
      )}
      {columns.length === 0 ? (
        <EmptyState icon={ListChecks} title="The board is empty" action={newTask}>
          No tasks yet. A task is one piece of work with an owner, an assignee and an expected
          result.
          {!board.data.canCreate && ' Whoever controls the room can create tasks.'}
        </EmptyState>
      ) : (
        <div className="flex flex-col gap-4 p-3 text-sm">
          {newTask && <div>{newTask}</div>}
          {columns.map((c) => (
            <section
              key={c.status}
              aria-label={statusLabel(c.status, null)}
              data-status={c.status}
              className="flex flex-col gap-2"
            >
              <h3 className="flex items-center gap-2 text-xs font-semibold text-ink-muted">
                <Badge tone={statusTone(c.status)}>{statusLabel(c.status, null)}</Badge>
                <span>({c.items.length})</span>
              </h3>
              <ul className="flex flex-col gap-2">
                {c.items.map((t) => (
                  <li key={t.id} data-testid="task-card">
                    <Card interactive className="flex items-center gap-2 p-3">
                      <div className="min-w-0 flex-1">
                        <Link
                          className="font-medium text-ink-strong underline-offset-2 hover:underline"
                          to={`/tasks/${t.id}`}
                        >
                          {t.title}
                        </Link>
                        <p className="text-xs text-ink-muted">
                          {t.kind} · {t.assignee ? attribute(t.assignee).name : 'unassigned'}
                        </p>
                      </div>
                      {t.assignee && (
                        <Avatar
                          name={attribute(t.assignee).name}
                          id={t.assignee.id}
                          kind={t.assignee.kind === 'user' ? 'person' : 'agent'}
                          size={24}
                        />
                      )}
                    </Card>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
