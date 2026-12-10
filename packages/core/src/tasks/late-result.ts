import type { Db, Tx } from '@koinos/db';
import { runCommand } from '../commands/receipts.js';
import { appendEvent } from '../feed/append.js';
import type { PatAuth } from '../pat/token.js';

/** Longest late-result text kept: 8 KB of supervisor tail (08 §3 step 5), 16 KB of bridge input (07). */
export const LATE_RESULT_SUPERVISOR_MAX_BYTES = 8 * 1024;
export const LATE_RESULT_BRIDGE_MAX_BYTES = 16 * 1024;

export interface LateResult {
  workspaceId: string;
  roomId: string;
  taskId: string;
  attemptNo: number;
  agentPrincipalId: string;
  runId: string | null;
  source: 'bridge' | 'supervisor';
  tool?: string;
  text: string;
}

const tail = (text: string, max: number): string =>
  Buffer.from(text).subarray(-max).toString().replace(/�/g, '');

/**
 * Evidence from an attempt that no longer counts (INV-18): one `attempt.late_result` event in the
 * task's room, never applied to the task. The only writer of that event, in the caller's transaction.
 */
export async function writeLateResult(tx: Tx, late: LateResult): Promise<void> {
  const max =
    late.source === 'bridge' ? LATE_RESULT_BRIDGE_MAX_BYTES : LATE_RESULT_SUPERVISOR_MAX_BYTES;
  await appendEvent(tx, {
    workspaceId: late.workspaceId,
    roomId: late.roomId,
    kind: 'attempt.late_result',
    subjectKind: 'attempt',
    subjectId: late.taskId,
    actorPrincipalId: late.agentPrincipalId,
    realPrincipalId: late.agentPrincipalId,
    payload: {
      taskId: late.taskId,
      attemptNo: late.attemptNo,
      runId: late.runId,
      source: late.source,
      ...(late.tool ? { tool: late.tool } : {}),
      text: tail(late.text, max),
    },
  });
}

/**
 * A fenced write from a PAT attempt-bound tool (`checkpoint`, `report`, `request_input`) is kept as
 * evidence in its own transaction, once per `(agent, command_key)` (INV-24). Only for an attempt the
 * agent executes; any other attempt records nothing (ruling 3). `run_id` is null. The task is unchanged.
 */
export async function recordPatLateResult(
  db: Db,
  auth: PatAuth,
  input: { taskId: string; attemptNo: number; commandKey: string; tool: string; args: unknown },
): Promise<void> {
  const row = await db
    .selectFrom('attempt as a')
    .innerJoin('task as t', 't.id', 'a.task_id')
    .select(['a.workspace_id', 'a.executor_principal_id', 't.room_id'])
    .where('a.task_id', '=', input.taskId)
    .where('a.attempt_no', '=', input.attemptNo)
    .where('a.workspace_id', '=', auth.workspaceId)
    .executeTakeFirst();
  if (!row || row.executor_principal_id !== auth.agent.principalId) return;
  await runCommand<{ recorded: true }>(
    db,
    {
      principalId: auth.agent.principalId,
      commandKey: `${input.commandKey}:late`,
      routeId: 'mcp pat late_result',
      authorize: async () => {},
    },
    async (tx) => {
      await writeLateResult(tx, {
        workspaceId: row.workspace_id,
        roomId: row.room_id,
        taskId: input.taskId,
        attemptNo: input.attemptNo,
        agentPrincipalId: auth.agent.principalId,
        runId: null,
        source: 'bridge',
        tool: input.tool,
        text: JSON.stringify(input.args),
      });
      return { status: 200, body: { recorded: true } };
    },
  );
}

/**
 * A fenced write from an attempt-bound MCP tool (`checkpoint`, `report`, `request_input`, attempt
 * `delegate`) is kept as evidence in its own transaction (the refused call stored nothing), once per
 * JSON-RPC call (INV-24). The task is unchanged.
 */
export async function recordBridgeLateResult(
  db: Db,
  input: { runId: string; callId: string | number; tool: string; args: unknown },
): Promise<void> {
  const run = await db
    .selectFrom('run as r')
    .innerJoin('task as t', 't.id', 'r.task_id')
    .select([
      'r.workspace_id',
      'r.agent_principal_id',
      'r.attempt_no',
      't.id as task_id',
      't.room_id',
    ])
    .where('r.id', '=', input.runId)
    .executeTakeFirst();
  if (!run || run.attempt_no === null) return;
  await runCommand<{ recorded: true }>(
    db,
    {
      principalId: run.agent_principal_id,
      commandKey: `run:${input.runId}:${String(input.callId)}:late`,
      routeId: 'mcp late_result',
      authorize: async () => {},
    },
    async (tx) => {
      await writeLateResult(tx, {
        workspaceId: run.workspace_id,
        roomId: run.room_id,
        taskId: run.task_id,
        attemptNo: run.attempt_no ?? 0,
        agentPrincipalId: run.agent_principal_id,
        runId: input.runId,
        source: 'bridge',
        tool: input.tool,
        text: JSON.stringify(input.args),
      });
      return { status: 200, body: { recorded: true } };
    },
  );
}
