import { enqueue, withTx, type Db, type Tx } from '@koinos/db';
import { startNextForPair } from '../runs/create.js';
import { getSystemPrincipalId } from '../places/workspaces.js';
import { canStartAttempt } from '../tasks/attempt-start.js';
import { activate } from '../tasks/lifecycle.js';
import { hasLiveAttempt, resumeAutomaticRestart } from '../tasks/recovery.js';
import type { TaskRow } from '../tasks/guard.js';
import type { HandoffRow } from './dto.js';
import type { By } from './shared.js';

type Who = { principalId: string; realPrincipalId: string };

/** Starts what the freeze held back for one locked task. */
async function resumeTask(tx: Tx, task: TaskRow, who: Who, exceptTaskId?: string): Promise<void> {
  if (task.id === exceptTaskId) return;
  if (!task.assignee_principal_id || (await hasLiveAttempt(tx, task.id))) return;
  if (task.status === 'recovering') await resumeAutomaticRestart(tx, task, who);
  // Every `active` task with an assignee and no live attempt had its start skipped while frozen (a first
  // start, a revision, a reassignment). Only the task whose attempt ends in this very transaction is
  // excluded (`exceptTaskId`): it is about to move on.
  else if (task.status === 'active' && (await canStartAttempt(tx, { kind: 'task', id: task.id }))) {
    await activate(tx, task, 'accept', who);
  }
}

/**
 * Starts what the freeze held back, after a `pending_checkpoint` transfer left that state (settled,
 * declined, cancelled or expired; #36 Q5): queued reply requests of a room target, an `active` task
 * whose start was skipped, and each `recovering` task whose automatic restart is unused (S7a's
 * `resumeAutomaticRestart`: only after a `failed` attempt, never after a person's stop, INV-20).
 * The caller holds the room, so a task row another transaction holds cannot be waited for (task
 * before room, 04 Lock order): such a task is not skipped silently but gets an idempotent
 * `handoff.resume` job that retries it once the other transaction is done.
 */
export async function resumeFrozenWork(
  tx: Tx,
  h: HandoffRow,
  by: By,
  exceptTaskId?: string,
): Promise<void> {
  const who = { principalId: by.actorPrincipalId, realPrincipalId: by.realPrincipalId };
  const base = () => {
    const q = tx
      .selectFrom('task')
      .selectAll()
      .where('workspace_id', '=', h.workspace_id)
      .where('status', 'in', ['recovering', 'active'])
      .where('assignee_principal_id', 'is not', null)
      .orderBy('id');
    return h.task_id ? q.where('id', '=', h.task_id) : q.where('room_id', '=', h.room_id ?? '');
  };
  const locked = await base().forUpdate().skipLocked().execute();
  const got = new Set(locked.map((x) => x.id));
  for (const task of locked) await resumeTask(tx, task, who, exceptTaskId);
  for (const other of await base().select('id').execute()) {
    if (got.has(other.id)) continue;
    await enqueue(tx, {
      lane: 'worker',
      kind: 'handoff.resume',
      workspaceId: h.workspace_id,
      payload: { taskId: other.id },
      dedupeKey: `handoff.resume:${h.id}:${other.id}`,
    });
  }
  if (!h.room_id) return;
  const pairs = await tx
    .selectFrom('reply_request')
    .select('agent_principal_id')
    .distinct()
    .where('room_id', '=', h.room_id)
    .where('state', '=', 'queued')
    .orderBy('agent_principal_id')
    .execute();
  for (const p of pairs) await startNextForPair(tx, h.room_id, p.agent_principal_id);
}

/** The `handoff.resume` job: locks the task alone (no room held), then resumes it if its gate is open. */
export async function resumeSkippedTask(db: Db, taskId: string): Promise<void> {
  await withTx(db, async (tx) => {
    const task = await tx
      .selectFrom('task')
      .selectAll()
      .where('id', '=', taskId)
      .forUpdate()
      .executeTakeFirst();
    if (!task) return;
    const system = await getSystemPrincipalId(tx, task.workspace_id).catch(
      () => task.owner_principal_id,
    );
    await resumeTask(tx, task, { principalId: system, realPrincipalId: system });
  });
}
