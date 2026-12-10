import { Link } from 'react-router';
import { isNotFound } from '../../api/client.js';
import { useTaskBoard } from '../../api/tasks.js';
import { attribute } from '../../lib/attribution.js';
import { NewTaskForm } from '../../tasks/NewTaskForm.js';
import { boardColumns, statusLabel } from '../../tasks/task-view.js';

/** Room · tasks (10 §2): the board by status; anyone who may create sees the New task form. */
export function Tasks({ roomId }: { roomId: string }) {
  const board = useTaskBoard(roomId);
  if (isNotFound(board.error)) return <p className="p-3 text-sm">Not found or no access</p>;
  if (!board.data) return <p className="p-3 text-sm text-gray-500">Loading…</p>;
  const columns = boardColumns(board.data.items);

  return (
    <div>
      {board.data.canCreate && (
        <NewTaskForm roomId={roomId} controlGeneration={board.data.controlGeneration} />
      )}
      {columns.length === 0 ? (
        <p className="p-3 text-sm text-gray-600">
          No tasks yet. A task is one piece of work with an owner, an assignee and an expected
          result.
        </p>
      ) : (
        <div className="flex flex-col gap-3 p-3 text-sm">
          {columns.map((c) => (
            <section key={c.status} aria-label={statusLabel(c.status, null)} data-status={c.status}>
              <h3 className="mb-1 text-xs font-semibold uppercase text-gray-500">
                {statusLabel(c.status, null)} ({c.items.length})
              </h3>
              <ul className="flex flex-col gap-1">
                {c.items.map((t) => (
                  <li
                    key={t.id}
                    data-testid="task-card"
                    className="rounded border border-gray-200 p-2"
                  >
                    <Link className="font-medium underline" to={`/tasks/${t.id}`}>
                      {t.title}
                    </Link>
                    <p className="text-xs text-gray-600">
                      {t.kind} · {t.assignee ? attribute(t.assignee).name : 'unassigned'}
                    </p>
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
