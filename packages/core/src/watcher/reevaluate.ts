import type { Tx } from '@koinos/db';
import { randomUUID } from 'node:crypto';
import { createReplyRequests } from '../chat/reply-requests.js';
import { appendEvent } from '../feed/append.js';
import { controllerOf } from '../sends/guards.js';

/**
 * Reevaluation of a stale task (08 §1 R4, §7 step 3, orchestrator ruling 7): one `system` message
 * "decision <key> changed" in the task's room and one reply request for the room's master, asked
 * by the task owner. It is read-only when the owner is not the task's effective controller
 * (INV-10). A room without a master gets the message only.
 */
export async function reevaluateTask(
  tx: Tx,
  input: {
    workspaceId: string;
    task: {
      id: string;
      room_id: string;
      owner_principal_id: string;
      controller_principal_id: string | null;
    };
    decisionKey: string;
    systemPrincipalId: string;
  },
): Promise<void> {
  const { task, workspaceId } = input;
  const messageId = randomUUID();
  const event = await appendEvent(tx, {
    workspaceId,
    roomId: task.room_id,
    kind: 'message.created',
    subjectKind: 'message',
    subjectId: messageId,
    actorPrincipalId: input.systemPrincipalId,
    realPrincipalId: input.systemPrincipalId,
    payload: { messageId },
  });
  await tx
    .insertInto('message')
    .values({
      id: messageId,
      workspace_id: workspaceId,
      room_id: task.room_id,
      seq: event.seq,
      author_principal_id: input.systemPrincipalId,
      real_principal_id: input.systemPrincipalId,
      body: `Decision ${input.decisionKey} changed. Task ${task.id} may rest on the old value.`,
    })
    .execute();
  const room = await tx
    .selectFrom('room')
    .select('master_agent_id')
    .where('id', '=', task.room_id)
    .executeTakeFirstOrThrow();
  if (!room.master_agent_id) return;
  const controller = task.controller_principal_id ?? (await controllerOf(tx, task.room_id));
  await createReplyRequests(
    tx,
    {
      principalId: task.owner_principal_id,
      realPrincipalId: task.owner_principal_id,
      workspaceId,
      kind: 'user',
      isAdmin: false,
    },
    {
      roomId: task.room_id,
      messageId,
      activations: [
        { agentId: room.master_agent_id, readOnly: controller !== task.owner_principal_id },
      ],
    },
  );
}
