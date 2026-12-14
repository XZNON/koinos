import type { Tx } from '@koinos/db';
import { roomReaders } from '../authz/audience.js';
import { RELATED_MAX } from './sections/task-text.js';
import type { RelatedTasks, TaskSummary } from './types.js';

/** Tasks shown in "Tasks in this room" (reply runs). */
export const ROOM_TASKS_LIMIT = 10;

const COLS = [
  't.id',
  't.version',
  't.kind',
  't.title',
  't.brief',
  't.status',
  't.outcome',
  't.result',
  't.output_room_id',
  'p.display_name as assignee_name',
] as const;

type Row = {
  id: string;
  version: number;
  kind: string;
  title: string;
  brief: string;
  status: string;
  outcome: string | null;
  result: unknown;
  output_room_id: string;
  assignee_name: string | null;
};

function resultText(result: unknown): string | null {
  if (!result || typeof result !== 'object') return null;
  const r = result as { summary?: unknown; details?: unknown };
  const parts = [r.summary, r.details].filter(
    (v): v is string => typeof v === 'string' && v !== '',
  );
  return parts.length ? parts.join('\n\n') : null;
}

/** Readers are those of the task's output room (I-1); the compiler filters on them. */
async function summarize(tx: Tx, rows: Row[], withBrief: boolean): Promise<TaskSummary[]> {
  const readers = await roomReaders(
    tx,
    rows.map((r) => r.output_room_id),
  );
  return rows.map((r) => ({
    id: r.id,
    version: r.version,
    kind: r.kind,
    title: r.title,
    status: r.status,
    assigneeName: r.assignee_name,
    outcome: r.outcome,
    ...(withBrief ? { brief: r.brief } : {}),
    result: resultText(r.result),
    readers: readers.get(r.output_room_id) ?? new Set<string>(),
  }));
}

const base = (tx: Tx, workspaceId: string) =>
  tx
    .selectFrom('task as t')
    .leftJoin('principal as p', 'p.id', 't.assignee_principal_id')
    .select([...COLS])
    .where('t.workspace_id', '=', workspaceId)
    // `ask` tasks and their results never enter a run's context (INV-08).
    .where('t.kind', '<>', 'ask');

/** The audience room's 10 most recently changed `work`/`verify` tasks (reply runs). */
export async function loadRoomTasks(
  tx: Tx,
  workspaceId: string,
  roomId: string,
): Promise<TaskSummary[]> {
  const rows = await base(tx, workspaceId)
    .where('t.output_room_id', '=', roomId)
    .orderBy('t.updated_at', 'desc')
    .orderBy('t.id', 'desc')
    .limit(ROOM_TASKS_LIMIT)
    .execute();
  return summarize(tx, rows as Row[], false);
}

/** Parent, dependencies and children of an attempt run's task; none for an `ask` task. */
export async function loadRelatedTasks(
  tx: Tx,
  workspaceId: string,
  task: { id: string; kind: string; parent_task_id: string | null },
): Promise<RelatedTasks | undefined> {
  if (task.kind === 'ask') return undefined;
  const parentRows = task.parent_task_id
    ? await base(tx, workspaceId).where('t.id', '=', task.parent_task_id).execute()
    : [];
  const depRows = await base(tx, workspaceId)
    .where('t.id', 'in', (eb) =>
      eb.selectFrom('task_dependency').select('depends_on_task_id').where('task_id', '=', task.id),
    )
    .orderBy('t.updated_at', 'desc')
    .limit(RELATED_MAX)
    .execute();
  const childRows = await base(tx, workspaceId)
    .where('t.parent_task_id', '=', task.id)
    .orderBy('t.updated_at', 'desc')
    .limit(RELATED_MAX)
    .execute();
  const parent = (await summarize(tx, parentRows as Row[], true))[0];
  const dependencies = await summarize(tx, depRows as Row[], false);
  const children = await summarize(tx, childRows as Row[], false);
  if (!parent && dependencies.length === 0 && children.length === 0) return undefined;
  return { ...(parent ? { parent } : {}), dependencies, children };
}
