import type { Tx } from '@koinos/db';
import { systemPrincipalId } from '../authz/roles.js';
import { createAskWakeRequest } from '../chat/reply-requests.js';
import { lockTask, type TaskRow } from '../tasks/guard.js';
import { activate, hasOpenWork, notifyTask, setStatus } from '../tasks/lifecycle.js';
import { writeNotification } from '../notifications/write.js';

export interface DecidedPublication {
  id: string;
  workspaceId: string;
  sourceRoomId: string;
  audienceRoomId: string;
  taskId: string | null;
}

/**
 * Locks, before any room (04 Lock order: task, room, ...), whatever the answer's asker is: its task
 * `FOR UPDATE`, or its reply request. Read unlocked first, then locked; `release` and `reject` call
 * it before `lockForPublication`. A publication with no ask task locks nothing.
 */
export async function lockAsker(tx: Tx, workspaceId: string, publicationId: string): Promise<void> {
  const ask = await tx
    .selectFrom('publication as p')
    .innerJoin('task as a', 'a.id', 'p.task_id')
    .select(['a.asked_from_task_id', 'a.asked_from_reply_request_id'])
    .where('p.id', '=', publicationId)
    .where('p.workspace_id', '=', workspaceId)
    .executeTakeFirst();
  if (ask?.asked_from_task_id) await lockTask(tx, workspaceId, ask.asked_from_task_id);
  if (ask?.asked_from_reply_request_id) {
    await tx
      .selectFrom('reply_request')
      .select('id')
      .where('id', '=', ask.asked_from_reply_request_id)
      .forUpdate()
      .execute();
  }
}

/**
 * The cancel and fail commands of an ask task take the asker first too (ruling 12 on #45): the
 * asker is found by an unlocked read of the ask task and locked before the ask task itself, the
 * order `release` and `reject` use. A task that is not an ask locks nothing here.
 */
export async function lockAskerOfAsk(
  tx: Tx,
  workspaceId: string,
  askTaskId: string,
): Promise<void> {
  const ask = await tx
    .selectFrom('task')
    .select(['kind', 'asked_from_task_id', 'asked_from_reply_request_id'])
    .where('id', '=', askTaskId)
    .where('workspace_id', '=', workspaceId)
    .executeTakeFirst();
  if (ask?.kind !== 'ask') return;
  if (ask.asked_from_task_id) await lockTask(tx, workspaceId, ask.asked_from_task_id);
  if (ask.asked_from_reply_request_id) {
    await tx
      .selectFrom('reply_request')
      .select('id')
      .where('id', '=', ask.asked_from_reply_request_id)
      .forUpdate()
      .execute();
  }
}

/**
 * Wakes the asker of an ask task (R4, ruling 7 on #45) when its answer is decided. A task asker
 * that waits (`dependency`) and has nothing else open gets a new run on its current attempt; a
 * reply-request asker gets a new reply request for the original message. Locks are already held
 * (`lockAsker`).
 */
async function wakeAsker(tx: Tx, ask: TaskRow): Promise<void> {
  const who = await systemPrincipalId(tx, ask.workspace_id);
  const system = { principalId: who, realPrincipalId: who };
  if (ask.asked_from_task_id) {
    const asker = await lockTask(tx, ask.workspace_id, ask.asked_from_task_id);
    if (asker.status !== 'waiting' || asker.waiting_kind !== 'dependency') return;
    if (await hasOpenWork(tx, asker.id)) return;
    const active = await setStatus(tx, asker, 'wake', system, { reason: 'ask_decided' });
    await activate(tx, active, 'ask_decided', system);
    return;
  }
  if (ask.asked_from_reply_request_id) {
    const original = await tx
      .selectFrom('reply_request')
      .selectAll()
      .where('id', '=', ask.asked_from_reply_request_id)
      .forUpdate()
      .executeTakeFirstOrThrow();
    await createAskWakeRequest(tx, original, ask.created_by);
  }
}

/**
 * Called in the deciding transaction when a publication leaves `pending` for `released` or
 * `rejected` (05 Task, 08 §1 R4). Only the first decided publication of an ask wakes its asker: a
 * superseding re-release does not.
 */
export async function onPublicationDecided(
  tx: Tx,
  publication: DecidedPublication,
  _outcome: 'released' | 'rejected',
): Promise<void> {
  if (!publication.taskId) return;
  const ask = await tx
    .selectFrom('task')
    .selectAll()
    .where('id', '=', publication.taskId)
    .where('kind', '=', 'ask')
    .executeTakeFirst();
  if (!ask) return;
  const earlier = await tx
    .selectFrom('publication')
    .select('id')
    .where('task_id', '=', ask.id)
    .where('id', '<>', publication.id)
    .where('state', '<>', 'pending')
    .executeTakeFirst();
  if (earlier) return;
  await wakeAsker(tx, ask);
}

/**
 * An ask task ended `cancelled` or `failed` without an answer: the asker is woken as for a
 * rejection and its accountable person gets a P1 (ruling 7 on #45). The caller holds the ask task.
 */
export async function onAskEndedUnanswered(tx: Tx, ask: TaskRow): Promise<void> {
  if (ask.kind !== 'ask') return;
  const answered = await tx
    .selectFrom('publication')
    .select('id')
    .where('task_id', '=', ask.id)
    .executeTakeFirst();
  if (answered) return;
  if (ask.asked_from_task_id) {
    const asker = await lockTask(tx, ask.workspace_id, ask.asked_from_task_id);
    await notifyTask(
      tx,
      asker,
      asker.owner_principal_id,
      1,
      'task.ask_unanswered',
      `task:${asker.id}:ask_unanswered:${ask.id}`,
    );
  } else if (ask.asked_from_reply_request_id) {
    const original = await tx
      .selectFrom('reply_request')
      .select(['id', 'requested_by', 'room_id'])
      .where('id', '=', ask.asked_from_reply_request_id)
      .executeTakeFirstOrThrow();
    await writeNotification(tx, {
      workspaceId: ask.workspace_id,
      principalId: original.requested_by,
      priority: 1,
      kind: 'task.ask_unanswered',
      roomId: original.room_id,
      // The asker's own request, in its own room: the answering room's task is not readable here.
      subjectKind: 'reply_request',
      subjectId: original.id,
      dedupeKey: `task:${ask.id}:ask_unanswered`,
    });
  }
  await wakeAsker(tx, ask);
}
