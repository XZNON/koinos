import type { HelperInput, TaskKind } from '@koinos/contracts';
import type { Db, Tx } from '@koinos/db';
import { retireAgentInTx } from '../agents/retire.js';
import { KoinosError } from '../errors.js';
import { insertVersion, templateByKey } from '../runs/definitions.js';
import { escalateLimit } from './escalate.js';
import type { TaskRow } from './guard.js';

/** Q-06 / INV-08 (D24): open helper tasks per parent task or per reply request. */
export const MAX_OPEN_HELPERS = 3;

/** The tools an attempt run gets from its definition, outside the intersection (INV-07). */
export const ATTEMPT_ONLY_TOOLS: readonly string[] = ['checkpoint', 'report', 'request_input'];

const TERMINAL = ['done', 'cancelled', 'failed'];

/** What code decides for a helper (INV-31): the model wrote only `name` and `duty`. */
export interface HelperPlan {
  templateKey: 'worker' | 'reviewer';
  accepts: string[];
  modelRoute: string;
  /** The definition's grant: (requested ∩ caller ∩ template) plus the template's structural tools. */
  toolGrant: string[];
  systemPrompt: string;
}

/**
 * The definition a helper gets (07 `delegate`). Template `worker` for `work`, `reviewer` for `verify`.
 * Grant = (requested, default the template's) ∩ the caller's grant ∩ the template's, plus the template's
 * structural tools. `callerGrant` null means no caller limit (a person). Route = the calling run's route,
 * else the template's default.
 */
export function planHelper(input: {
  kind: TaskKind;
  requested: readonly string[] | undefined;
  callerGrant: readonly string[] | null;
  callerRoute: string | null;
}): HelperPlan {
  if (input.kind !== 'work' && input.kind !== 'verify') {
    throw new KoinosError('validation_failed', 'A helper can take work or a check only');
  }
  const t = templateByKey(input.kind === 'work' ? 'worker' : 'reviewer');
  const template = new Set<string>(t.tool_grant);
  const caller = input.callerGrant ? new Set(input.callerGrant) : null;
  const base = input.requested ?? t.tool_grant;
  const granted = [...new Set(base)].filter(
    (tool) => template.has(tool) && (caller === null || caller.has(tool)),
  );
  const structural = t.tool_grant.filter((tool) => ATTEMPT_ONLY_TOOLS.includes(tool));
  return {
    templateKey: t.key as 'worker' | 'reviewer',
    accepts: [input.kind],
    modelRoute: input.callerRoute ?? t.model_route,
    toolGrant: [
      ...new Set([...granted.filter((x) => !ATTEMPT_ONLY_TOOLS.includes(x)), ...structural]),
    ],
    systemPrompt: t.system_prompt,
  };
}

/**
 * INV-08: fewer than `MAX_OPEN_HELPERS` open tasks assigned to helpers under the same parent task, or the
 * same reply request. The parent task or reply request is locked by the caller (it is the counter's lock).
 * Over the limit: one P1 to the accountable owner, then `limit_exceeded`.
 */
export async function assertHelperAllowed(
  db: Db,
  tx: Tx,
  c: {
    workspaceId: string;
    roomId: string;
    ownerId: string;
    commandKey: string;
    parentTaskId: string | null;
    replyRequestId: string | null;
  },
): Promise<void> {
  const room = await tx
    .selectFrom('room')
    .select('kind')
    .where('id', '=', c.roomId)
    .where('workspace_id', '=', c.workspaceId)
    .executeTakeFirst();
  if (!room) throw new KoinosError('not_found', 'Not found');
  if (room.kind === 'home') {
    throw new KoinosError('validation_failed', 'A Home has no helpers');
  }
  let subject: { kind: 'task' | 'reply_request'; id: string };
  if (c.parentTaskId) {
    await tx.selectFrom('task').select('id').where('id', '=', c.parentTaskId).forUpdate().execute();
    subject = { kind: 'task', id: c.parentTaskId };
  } else if (c.replyRequestId) {
    await tx
      .selectFrom('reply_request')
      .select('id')
      .where('id', '=', c.replyRequestId)
      .forUpdate()
      .execute();
    subject = { kind: 'reply_request', id: c.replyRequestId };
  } else {
    // A person's root task has no parent to count under.
    return;
  }
  let q = tx
    .selectFrom('task as t')
    .select('t.id')
    .where('t.status', 'not in', TERMINAL)
    .where((eb) =>
      eb.exists(
        eb
          .selectFrom('agent_definition as d')
          .select('d.id')
          .whereRef('d.principal_id', '=', 't.assignee_principal_id')
          .where('d.scope', '=', 'task'),
      ),
    );
  q =
    subject.kind === 'task'
      ? q.where('t.parent_task_id', '=', subject.id)
      : q.where('t.delegated_from_reply_request_id', '=', subject.id);
  const open = await q.execute();
  if (open.length >= MAX_OPEN_HELPERS) {
    await escalateLimit(db, {
      workspaceId: c.workspaceId,
      roomId: c.roomId,
      ownerId: c.ownerId,
      subjectKind: subject.kind,
      subjectId: subject.id,
      commandKey: c.commandKey,
      kind: 'helper_limit',
    });
    throw new KoinosError(
      'limit_exceeded',
      `At most ${MAX_OPEN_HELPERS} open helper tasks per task or request`,
    );
  }
}

/** The helper principal, written before its task (a helper is the task's assignee, so the task needs the principal). */
export async function createHelperPrincipal(
  tx: Tx,
  workspaceId: string,
  helper: HelperInput,
): Promise<string> {
  const row = await tx
    .insertInto('principal')
    .values({ workspace_id: workspaceId, kind: 'agent', display_name: helper.name })
    .returning('id')
    .executeTakeFirstOrThrow();
  return row.id;
}

/**
 * The helper's definition and its one `direct` row, once its task exists (`task_id` references it).
 * `createdBy` is the calling agent, or the person who created the task (INV-31).
 */
export async function attachHelper(
  tx: Tx,
  c: {
    workspaceId: string;
    principalId: string;
    task: TaskRow;
    plan: HelperPlan;
    helper: HelperInput;
    createdBy: string;
  },
): Promise<void> {
  await insertVersion(tx, c.workspaceId, c.principalId, 1, {
    templateKey: c.plan.templateKey,
    kind: 'specialist',
    team: null,
    accepts: c.plan.accepts,
    modelRoute: c.plan.modelRoute,
    toolGrant: c.plan.toolGrant,
    systemPrompt: c.plan.systemPrompt,
    direction: c.helper.duty,
    place: { scope: 'task', taskId: c.task.id },
    createdBy: c.createdBy,
  });
  await tx
    .insertInto('room_member')
    .values({
      workspace_id: c.workspaceId,
      room_id: c.task.room_id,
      principal_id: c.principalId,
      access: 'direct',
      roles: [],
      added_by: c.createdBy,
    })
    .execute();
}

/** Whether `principalId` is a live helper of `taskId` (scope `task`, for exactly this task). */
async function liveHelperOf(tx: Tx, principalId: string, taskId: string): Promise<boolean> {
  const d = await tx
    .selectFrom('agent_definition')
    .select('id')
    .where('principal_id', '=', principalId)
    .where('scope', '=', 'task')
    .where('task_id', '=', taskId)
    .where('status', '<>', 'retired')
    .limit(1)
    .executeTakeFirst();
  return d !== undefined;
}

/**
 * Helper end (05, INV-31): called by the one transition function in the transaction that moves a task
 * to `done`, `cancelled` or `failed`, or assigns it to another principal. When the task's previous
 * assignee is its helper, the helper's row is deleted, its queued reply requests are cancelled, its
 * definition is retired and `agent.retired` is written into the task's room. The attempt run that is
 * ending keeps going on its pinned version.
 */
export async function retireHelperOnTaskChange(
  tx: Tx,
  before: TaskRow,
  after: TaskRow,
  who: { principalId: string; realPrincipalId: string },
): Promise<void> {
  const helperId = before.assignee_principal_id;
  if (!helperId) return;
  const ended = TERMINAL.includes(after.status);
  if (!ended && after.assignee_principal_id === helperId) return;
  if (!(await liveHelperOf(tx, helperId, before.id))) return;
  await retireAgentInTx(tx, { workspaceId: before.workspace_id, ...who }, helperId, {
    skipLockedRuns: true,
    extraRoomIds: [before.room_id],
  });
}
