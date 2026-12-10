import type { Tx } from '@koinos/db';
import { registerDispatchEndHook } from '../sends/dispatch-end-hooks.js';
import { START_GATES } from '../tasks/attempt-start.js';
import { ATTEMPT_END_HOOKS } from '../tasks/attempt-end-hooks.js';
import { checkpointState, isQuiet } from './checkpoint.js';
import { isFrozen } from './freeze.js';
import { settleTransfer } from './settle.js';
import { closeHandoff, hasDirectAccess, lockHandoff, systemBy } from './shared.js';

/**
 * Settles the `pending_checkpoint` transfers that wait on this task, its room, or an action's room
 * or task, once nothing live is left (05 Handoff; INV-22, INV-23). It runs inside the transaction
 * that ended the attempt or the dispatch, which already holds task and room (Q7), and rechecks every
 * guard under lock: a grantor who no longer owns the target, or a recipient who lost access, ends
 * the transfer `cancelled` instead. A throwing settle rolls the whole transaction back.
 */
export async function settleReadyTransfers(
  tx: Tx,
  workspaceId: string,
  where: { taskId?: string | null; roomId?: string | null; endingTaskId?: string },
): Promise<void> {
  const { taskId, roomId } = where;
  if (!taskId && !roomId) return;
  const pending = await tx
    .selectFrom('handoff')
    .selectAll()
    .where('workspace_id', '=', workspaceId)
    .where('kind', '=', 'transfer')
    .where('state', '=', 'pending_checkpoint')
    .where((eb) =>
      eb.or([
        ...(taskId ? [eb('task_id', '=', taskId)] : []),
        ...(roomId ? [eb('room_id', '=', roomId)] : []),
      ]),
    )
    .orderBy('id')
    .execute();
  for (const seen of pending) {
    const { handoff, target } = await lockHandoff(tx, seen);
    if (handoff.state !== 'pending_checkpoint') continue;
    const by = await systemBy(tx, handoff);
    const stillValid =
      target.owner === handoff.from_principal_id &&
      handoff.expected_generation === target.ownershipGeneration &&
      (await hasDirectAccess(tx, workspaceId, handoff.to_principal_id, target.roomId));
    if (!stillValid) {
      await closeHandoff(tx, handoff, target, 'cancelled', by);
      continue;
    }
    if (isQuiet(await checkpointState(tx, target)))
      await settleTransfer(tx, handoff, target, by, where.endingTaskId);
  }
}

let registered = false;

/** Registers the freeze gate and the two settle hooks once (append-only registries, 11). */
export function registerTransferHooks(): void {
  if (registered) return;
  registered = true;
  START_GATES.push(async (tx, target) => {
    if (target.kind === 'room') return !(await isFrozen(tx, { roomId: target.id }));
    const task = await tx
      .selectFrom('task')
      .select('room_id')
      .where('id', '=', target.id)
      .executeTakeFirst();
    return !(await isFrozen(tx, { taskId: target.id, ...(task ? { roomId: task.room_id } : {}) }));
  });
  ATTEMPT_END_HOOKS.push(async (tx, event) => {
    const task = await tx
      .selectFrom('task')
      .select('room_id')
      .where('id', '=', event.taskId)
      .executeTakeFirst();
    await settleReadyTransfers(tx, event.workspaceId, {
      taskId: event.taskId,
      roomId: task?.room_id ?? null,
      endingTaskId: event.taskId,
    });
  });
  registerDispatchEndHook((tx, end) =>
    settleReadyTransfers(tx, end.workspaceId, { taskId: end.taskId, roomId: end.roomId }),
  );
}

registerTransferHooks();
