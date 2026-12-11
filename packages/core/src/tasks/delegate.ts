import type { DelegateInput, DelegateOutput, ReportInput, ReportOutput } from '@koinos/contracts';
import type { Db, Tx } from '@koinos/db';
import { runCommand } from '../commands/receipts.js';
import { KoinosError } from '../errors.js';
import { appendEvent } from '../feed/append.js';
import type { RunAuth } from '../runs/token.js';
import { endAttemptCompleted } from './attempt-end.js';
import { escalateLimit } from './escalate.js';
import type { TaskRow } from './guard.js';
import {
  ATTEMPT_ONLY_TOOLS,
  assertHelperAllowed,
  attachHelper,
  createHelperPrincipal,
  planHelper,
} from './helpers.js';
import { latestDefinition, offerTo, requireReader } from './lifecycle.js';
import { childDepth, childGrant } from './rules.js';

const LIVE_RUN = ['starting', 'running', 'paused_provider'];
const ATTEMPT_ONLY = ATTEMPT_ONLY_TOOLS;

/** The attempt-only tools act on the child's own task, so a reply run (which lacks them) may pass them on. */
const delegable = (grant: readonly string[]): string[] =>
  grant.filter((tool) => !ATTEMPT_ONLY.includes(tool));

interface LiveRun {
  state: string;
  token_revoked_at: Date | null;
  control_generation: number | null;
  read_only: boolean;
  reply_request_id: string | null;
  task_id: string | null;
  attempt_no: number | null;
}

export async function lockLiveRun(tx: Tx, runId: string): Promise<LiveRun> {
  const run = await tx
    .selectFrom('run')
    .select([
      'state',
      'token_revoked_at',
      'control_generation',
      'read_only',
      'reply_request_id',
      'task_id',
      'attempt_no',
    ])
    .where('id', '=', runId)
    .forUpdate()
    .executeTakeFirst();
  if (!run || run.token_revoked_at || !LIVE_RUN.includes(run.state)) {
    throw new KoinosError('unauthenticated', 'The run has ended');
  }
  return run;
}

/**
 * `delegate` for a run token (07, INV-07). The parent is the run's task (an attempt run, fenced) or
 * none (a reply-request run: the task is a root, depth 0, owned by the requester). The child lives in
 * the run's audience room; its grant is `tool_grant` ∩ the caller's grant ∩ the assignee
 * definition's grant, so a model can never widen it. Depth past 2 is `limit_exceeded` with one P1 to
 * the accountable owner, written before the refusal (ruling 13 on #24). Suitability is checked at
 * accept: unsuitable → `unassigned` + P1 to owner and lead (V1-22).
 */
export async function bridgeDelegate(
  db: Db,
  auth: RunAuth,
  input: DelegateInput,
  callId: string | number,
): Promise<DelegateOutput> {
  const commandKey = `run:${auth.runId}:${String(callId)}`;
  const result = await runCommand<DelegateOutput>(
    db,
    {
      principalId: auth.agentPrincipalId,
      commandKey,
      routeId: 'mcp delegate',
      authorize: async () => {},
      body: input,
    },
    async (tx) => {
      const run = await lockLiveRun(tx, auth.runId);
      if (run.read_only) throw new KoinosError('forbidden', 'A read-only run cannot delegate');
      let parent: TaskRow | undefined;
      if (run.task_id) {
        parent = await tx
          .selectFrom('task')
          .selectAll()
          .where('id', '=', run.task_id)
          .where('workspace_id', '=', auth.workspaceId)
          .forUpdate()
          .executeTakeFirstOrThrow();
        if (parent.current_attempt_no !== run.attempt_no || parent.status !== 'active') {
          throw new KoinosError('fenced', 'This attempt is no longer the current one');
        }
        if (!run.read_only && run.control_generation !== parent.control_generation) {
          throw new KoinosError('stale_generation', 'The control changed hands during this run');
        }
      } else {
        const room = await tx
          .selectFrom('room')
          .select('control_generation')
          .where('id', '=', auth.audienceRoomId)
          .where('workspace_id', '=', auth.workspaceId)
          .executeTakeFirst();
        if (!room) throw new KoinosError('not_found', 'Not found');
        if (run.control_generation !== room.control_generation) {
          throw new KoinosError('stale_generation', 'The control changed hands during this run');
        }
      }
      const request = run.reply_request_id
        ? await tx
            .selectFrom('reply_request')
            .select('requested_by')
            .where('id', '=', run.reply_request_id)
            .executeTakeFirst()
        : undefined;
      const ownerId = parent?.owner_principal_id ?? request?.requested_by;
      if (!ownerId) throw new KoinosError('forbidden', 'This run has no accountable owner');
      return delegateChild(db, tx, {
        workspaceId: auth.workspaceId,
        roomId: auth.audienceRoomId,
        parent,
        ownerId,
        agentPrincipalId: auth.agentPrincipalId,
        realPrincipalId: auth.actingForPrincipalId,
        callerGrant: auth.toolGrant,
        callerRoute: (
          await tx
            .selectFrom('agent_definition')
            .select('model_route')
            .where('id', '=', auth.agentDefinitionId)
            .executeTakeFirstOrThrow()
        ).model_route,
        replyRequestId: run.reply_request_id,
        commandKey,
        input,
      });
    },
  );
  return result.body;
}

export interface ChildContext {
  workspaceId: string;
  roomId: string;
  parent: TaskRow | undefined;
  ownerId: string;
  agentPrincipalId: string;
  /** The `real_principal_id` of the child's `task.created` event. */
  realPrincipalId: string;
  /** The caller's tool grant; the child's grant is requested ∩ this ∩ the assignee's (INV-07). */
  callerGrant: readonly string[];
  /** The calling run's model route; a helper takes it (D24). Null for a PAT: the template's default. */
  callerRoute: string | null;
  /** The reply request of a reply-request run, the helper limit's counter when there is no parent task (INV-08). */
  replyRequestId: string | null;
  commandKey: string;
  input: DelegateInput;
}

/** Creates the child task and offers it; shared by the run and the PAT forms of `delegate` (INV-07). */
export async function delegateChild(
  db: Db,
  tx: Tx,
  c: ChildContext,
): Promise<{ status: number; body: DelegateOutput }> {
  const { parent, ownerId, commandKey } = c;
  let depth = 0;
  if (parent) {
    try {
      depth = childDepth(parent.depth);
    } catch (err) {
      await escalateLimit(db, {
        workspaceId: c.workspaceId,
        roomId: c.roomId,
        ownerId,
        subjectKind: 'task',
        subjectId: parent.id,
        commandKey,
      });
      throw err;
    }
  }
  const roomId = c.roomId;
  const helper = c.input.helper;
  if (helper) {
    await assertHelperAllowed(db, tx, {
      workspaceId: c.workspaceId,
      roomId,
      ownerId,
      commandKey,
      parentTaskId: parent?.id ?? null,
      replyRequestId: c.replyRequestId,
    });
  } else if (!c.input.assignee_id) {
    throw new KoinosError('validation_failed', 'Give exactly one of assignee_id and helper');
  }
  const plan = helper
    ? planHelper({
        kind: c.input.kind,
        requested: c.input.tool_grant,
        callerGrant: delegable(c.callerGrant),
        callerRoute: c.callerRoute,
      })
    : undefined;
  const helperId = helper ? await createHelperPrincipal(tx, c.workspaceId, helper) : undefined;
  const assignee = helperId
    ? { id: helperId, kind: 'agent' as const }
    : await requireReader(tx, c.workspaceId, roomId, c.input.assignee_id ?? '', 'assignee');
  if (c.input.reviewer_id) {
    const reviewer = await requireReader(
      tx,
      c.workspaceId,
      roomId,
      c.input.reviewer_id,
      'reviewer',
    );
    if (reviewer.kind !== 'user') {
      throw new KoinosError('validation_failed', 'A reviewer is a person');
    }
  }
  const deps = [...new Set(c.input.depends_on ?? [])];
  if (deps.length > 0) {
    const found = await tx
      .selectFrom('task')
      .select('id')
      .where('id', 'in', deps)
      .where('workspace_id', '=', c.workspaceId)
      .where('room_id', '=', roomId)
      .forShare()
      .execute();
    if (found.length !== deps.length) {
      throw new KoinosError('validation_failed', 'A dependency is not a task of this room');
    }
  }
  // INV-07: requested ∩ caller ∩ assignee. A person or an unsuitable agent adds no limit of its own.
  const definition =
    assignee.kind === 'agent' && !plan ? await latestDefinition(tx, assignee.id) : undefined;
  const toolGrant = childGrant(
    c.input.tool_grant,
    delegable(c.callerGrant),
    delegable(plan ? plan.toolGrant : definition ? definition.tool_grant : c.callerGrant),
  );
  const row = await tx
    .insertInto('task')
    .values({
      workspace_id: c.workspaceId,
      room_id: roomId,
      requested_in_room_id: roomId,
      output_room_id: roomId,
      parent_task_id: parent?.id ?? null,
      depth,
      kind: c.input.kind,
      team: null,
      title: c.input.title,
      brief: c.input.brief,
      expected_result: c.input.expected_result,
      completion_requires: c.input.completion_requires ?? ['work'],
      created_by: c.agentPrincipalId,
      owner_principal_id: ownerId,
      assignee_principal_id: assignee.id,
      reviewer_principal_id: c.input.reviewer_id ?? null,
      status: 'offered',
      tool_grant: toolGrant,
      delegated_from_reply_request_id: c.replyRequestId,
    })
    .returningAll()
    .executeTakeFirstOrThrow();
  if (helper && helperId && plan) {
    await attachHelper(tx, {
      workspaceId: c.workspaceId,
      principalId: helperId,
      task: row,
      plan,
      helper,
      createdBy: c.agentPrincipalId,
    });
  }
  if (deps.length > 0) {
    await tx
      .insertInto('task_dependency')
      .values(deps.map((d) => ({ task_id: row.id, depends_on_task_id: d })))
      .execute();
  }
  await appendEvent(tx, {
    workspaceId: c.workspaceId,
    roomId,
    kind: 'task.created',
    subjectKind: 'task',
    subjectId: row.id,
    actorPrincipalId: c.agentPrincipalId,
    realPrincipalId: c.realPrincipalId,
    payload: { taskId: row.id, kind: row.kind, parentTaskId: row.parent_task_id, depth },
  });
  const settled = await offerTo(tx, row, {
    principalId: c.agentPrincipalId,
    realPrincipalId: c.agentPrincipalId,
  });
  const final = await tx
    .selectFrom('task')
    .select('status')
    .where('id', '=', settled.id)
    .executeTakeFirstOrThrow();
  return {
    status: 200,
    body: { task_id: row.id, status: final.status as DelegateOutput['status'], depth },
  };
}

/**
 * `report` for an attempt run (07, 1(A) on #24): ends the run's attempt `completed` and moves the
 * task to `review` or `done` (05). The attempt comes from the run row; a report from an attempt that
 * is no longer current is `fenced`. Idempotent on the JSON-RPC request ID (INV-24).
 */
export async function bridgeReport(
  db: Db,
  auth: RunAuth,
  input: ReportInput,
  callId: string | number,
): Promise<ReportOutput> {
  const result = await runCommand<ReportOutput>(
    db,
    {
      principalId: auth.agentPrincipalId,
      commandKey: `run:${auth.runId}:${String(callId)}`,
      routeId: 'mcp report',
      authorize: async () => {},
      body: input,
    },
    async (tx) => {
      const run = await lockLiveRun(tx, auth.runId);
      if (!run.task_id || run.attempt_no === null || run.read_only) {
        throw new KoinosError('forbidden', 'Only an attempt run can report');
      }
      const task = await endAttemptCompleted(tx, {
        workspaceId: auth.workspaceId,
        taskId: run.task_id,
        attemptNo: run.attempt_no,
        agentPrincipalId: auth.agentPrincipalId,
        report: {
          summary: input.summary,
          ...(input.outcome ? { outcome: input.outcome } : {}),
          ...(input.details ? { details: input.details } : {}),
          evidenceRefs: input.evidence_refs,
          citedDecisionRevisionIds: input.cited_decision_revision_ids,
          ...(input.answer ? { answer: input.answer } : {}),
          runId: auth.runId,
        },
      });
      const publication =
        task.kind === 'ask'
          ? await tx
              .selectFrom('publication')
              .select('id')
              .where('task_id', '=', task.id)
              .orderBy('created_at', 'desc')
              .orderBy('id', 'desc')
              .executeTakeFirst()
          : undefined;
      return {
        status: 200,
        body: {
          task_status: task.status as ReportOutput['task_status'],
          ...(publication ? { publication_id: publication.id } : {}),
        },
      };
    },
  );
  return result.body;
}
