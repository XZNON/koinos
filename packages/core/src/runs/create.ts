import { enqueue, type Tx } from '@koinos/db';
import { controllerOf } from '../sends/guards.js';
import { isFrozen } from '../handoffs/freeze.js';
import { sql, type Selectable } from 'kysely';
import type { DB } from '@koinos/db';

/** `KOINOS_RUN_BUDGET_USD` default (08 §3) in micro-USD. */
export const DEFAULT_RUN_BUDGET_MICROUSD = 500_000;

let runBudgetMicrousd = DEFAULT_RUN_BUDGET_MICROUSD;

/** Sets the budget new runs get (`KOINOS_RUN_BUDGET_USD`); called once at web and worker boot. */
export function setRunBudgetMicrousd(microusd: number): void {
  runBudgetMicrousd = microusd;
}

/** Run states that occupy the (room, agent) slot. */
const LIVE_STATES = ['queued', 'starting', 'running', 'paused_provider'];

/**
 * Starts the next queued reply request of one (room, agent) pair (08 §1): when no run of the pair
 * is live, the oldest `queued` request without a run gets a `queued` run (token_hash NULL, the
 * pinned definition version, audience = the request's room, acting-for = the requester) and a
 * `run.start` job. Serialized per pair by an advisory lock. Returns the new run's ID, if any.
 */
export async function startNextForPair(
  tx: Tx,
  roomId: string,
  agentPrincipalId: string,
): Promise<string | null> {
  await sql`SELECT pg_advisory_xact_lock(hashtextextended(${`pair:${roomId}:${agentPrincipalId}`}, 0))`.execute(
    tx,
  );
  // A transfer waiting on this room freezes new reply runs; the requests stay queued (08 §1, #36 Q5).
  if (await isFrozen(tx, { roomId })) return null;
  const live = await tx
    .selectFrom('run as r')
    .innerJoin('reply_request as q', 'q.id', 'r.reply_request_id')
    .select('r.id')
    .where('q.room_id', '=', roomId)
    .where('q.agent_principal_id', '=', agentPrincipalId)
    .where('r.state', 'in', LIVE_STATES)
    .executeTakeFirst();
  if (live) return null;
  const next = await tx
    .selectFrom('reply_request as q')
    .selectAll('q')
    .where('q.room_id', '=', roomId)
    .where('q.agent_principal_id', '=', agentPrincipalId)
    .where('q.state', '=', 'queued')
    .where((eb) =>
      eb.not(
        eb.exists(
          eb
            .selectFrom('run as r')
            .select('r.id')
            .whereRef('r.reply_request_id', '=', 'q.id')
            .where('r.state', 'in', LIVE_STATES),
        ),
      ),
    )
    .orderBy('q.created_at')
    .orderBy('q.id')
    .limit(1)
    .executeTakeFirst();
  if (!next) return null;
  // A request stopped by a daily ceiling waits for its `reply_request.resume` job (DN-12); the pair waits with it.
  if (next.resume_at) return null;
  const definition = await tx
    .selectFrom('agent_definition')
    .select('id')
    .where('principal_id', '=', next.agent_principal_id)
    .orderBy('version', 'desc')
    .limit(1)
    .executeTakeFirstOrThrow();
  const run = await tx
    .insertInto('run')
    .values({
      workspace_id: next.workspace_id,
      room_id: next.room_id,
      agent_principal_id: next.agent_principal_id,
      agent_definition_id: definition.id,
      reply_request_id: next.id,
      acting_for_principal_id: next.requested_by,
      audience_room_id: next.room_id,
      read_only: next.read_only,
      budget_microusd: String(runBudgetMicrousd),
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  await enqueue(tx, {
    lane: 'worker',
    kind: 'run.start',
    workspaceId: next.workspace_id,
    payload: { runId: run.id },
    dedupeKey: `run.start:${run.id}`,
  });
  return run.id;
}

/**
 * Creates the `queued` run of an attempt (05 Run: acting-for = the task owner; audience =
 * `output_room_id`, fixed here) and its `run.start` job. The definition version is pinned now.
 * The run's tool grant is computed at claim (07). Returns the run's ID.
 */
export async function createAttemptRun(
  tx: Tx,
  task: Selectable<DB['task']>,
  attemptNo: number,
  options: { runAt?: Date } = {},
): Promise<string> {
  if (!task.assignee_principal_id) throw new Error('An attempt run needs an assignee');
  const definition = await tx
    .selectFrom('agent_definition')
    .select('id')
    .where('principal_id', '=', task.assignee_principal_id)
    .orderBy('version', 'desc')
    .limit(1)
    .executeTakeFirstOrThrow();
  // 05 Run: an `ask` attempt acts for the answering room's controller at run creation; the asker
  // and its person gain no read. Other attempts act for the task owner.
  const actingFor =
    task.kind === 'ask'
      ? ((await controllerOf(tx, task.room_id)) ?? task.owner_principal_id)
      : task.owner_principal_id;
  const run = await tx
    .insertInto('run')
    .values({
      workspace_id: task.workspace_id,
      room_id: task.room_id,
      agent_principal_id: task.assignee_principal_id,
      agent_definition_id: definition.id,
      task_id: task.id,
      attempt_no: attemptNo,
      acting_for_principal_id: actingFor,
      audience_room_id: task.output_room_id,
      read_only: false,
      budget_microusd: String(runBudgetMicrousd),
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  // One live run per attempt (08 §3 step 6): while another run of the attempt is live, this one
  // waits `queued` with no job; `startNextForAttempt` gives it its job when the other ends.
  const other = await tx
    .selectFrom('run')
    .select('id')
    .where('task_id', '=', task.id)
    .where('attempt_no', '=', attemptNo)
    .where('id', '<>', run.id)
    .where('state', 'in', LIVE_STATES)
    .executeTakeFirst();
  if (other) return run.id;
  await enqueue(tx, {
    lane: 'worker',
    kind: 'run.start',
    workspaceId: task.workspace_id,
    payload: { runId: run.id },
    dedupeKey: `run.start:${run.id}`,
    ...(options.runAt ? { runAt: options.runAt } : {}),
  });
  return run.id;
}

/**
 * After an attempt run ends: the oldest `queued` run of the attempt gets its `run.start` job when no
 * other run of the attempt is live. A repeated call finds the job by its dedupe key. Returns its ID.
 */
export async function startNextForAttempt(
  tx: Tx,
  workspaceId: string,
  taskId: string,
  attemptNo: number,
): Promise<string | null> {
  const runs = await tx
    .selectFrom('run')
    .select(['id', 'state'])
    .where('task_id', '=', taskId)
    .where('attempt_no', '=', attemptNo)
    .where('state', 'in', LIVE_STATES)
    .orderBy('created_at')
    .orderBy('id')
    .execute();
  const next = runs[0];
  if (!next || runs.some((r) => r.state !== 'queued')) return null;
  await enqueue(tx, {
    lane: 'worker',
    kind: 'run.start',
    workspaceId,
    payload: { runId: next.id },
    dedupeKey: `run.start:${next.id}`,
  });
  return next.id;
}
