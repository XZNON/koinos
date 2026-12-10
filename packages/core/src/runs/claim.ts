import type { RunError } from '@koinos/contracts';
import { sql } from 'kysely';
import { complete, enqueue, withTx, type Db, type JobClaim, type Tx } from '@koinos/db';
import { DEFAULT_CONTEXT_TOKENS } from '../compiler/budget.js';
import { compile } from '../compiler/compile.js';
import { loadSnapshot } from '../compiler/load.js';
import { KoinosError } from '../errors.js';
import { appendEvent } from '../feed/append.js';
import { controllerOf } from '../sends/guards.js';
import { emitReplyRequestEvent, refreshQueuedPositions } from '../chat/reply-requests.js';
import { endRunInTx } from './end.js';
import { mintRunToken } from './token.js';

/** `KOINOS_RUN_WALL_CLOCK_SECONDS` default (08 §3). */
export const DEFAULT_WALL_CLOCK_SECONDS = 600;

export type ClaimResult =
  | {
      status: 'claimed';
      runId: string;
      /** The bearer token. Returned once, to the supervisor; only its SHA-256 is stored. */
      token: string;
      context: string;
      modelRoute: string;
      workspaceId: string;
      roomId: string;
      agentPrincipalId: string;
      toolGrant: string[];
    }
  | { status: 'superseded' }
  | { status: 'failed'; error: RunError };

export interface ClaimOptions {
  /** `route.context_tokens` of the run's model route; default 32 000. */
  tokenBudget?: number;
  wallClockSeconds?: number;
  /** The claimed `run.start` job, completed in the same transaction. */
  job?: JobClaim;
}

/**
 * 08 §3 step 1, in one transaction. Guard: the run is `queued` and its reply request still `queued`
 * (else the run ends `failed(superseded)` with no token ever minted). Then: mint the token and store
 * its hash, compile the context, write the manifest, set the run `starting` with its `tool_grant`
 * and `control_generation`, the request `running`, enqueue `run.watchdog`, and complete the job.
 * A compile that overflows the budget fails the run `context_overflow`.
 */
export function claimRun(db: Db, runId: string, options: ClaimOptions = {}): Promise<ClaimResult> {
  return withTx(db, async (tx) => {
    const result = await claimInTx(tx, runId, options);
    if (options.job) await complete(tx, options.job);
    return result;
  });
}

async function claimInTx(tx: Tx, runId: string, options: ClaimOptions): Promise<ClaimResult> {
  const run = await tx
    .selectFrom('run')
    .selectAll()
    .where('id', '=', runId)
    .forUpdate()
    .executeTakeFirst();
  if (!run) throw new KoinosError('not_found', 'Not found');
  const request = run.reply_request_id
    ? await tx
        .selectFrom('reply_request')
        .selectAll()
        .where('id', '=', run.reply_request_id)
        .forUpdate()
        .executeTakeFirst()
    : undefined;
  // 05 Run, claim guard: a reply run needs its request still queued; an attempt run needs its attempt
  // still current and starting and its task active (INV-18). Otherwise it ends failed(superseded).
  let current = request !== undefined && request.state === 'queued';
  if (run.task_id) {
    const task = await tx
      .selectFrom('task')
      .select(['status', 'current_attempt_no'])
      .where('id', '=', run.task_id)
      .forUpdate()
      .executeTakeFirst();
    const attempt = await tx
      .selectFrom('attempt')
      .select('state')
      .where('task_id', '=', run.task_id)
      .where('attempt_no', '=', run.attempt_no ?? -1)
      .forUpdate()
      .executeTakeFirst();
    current =
      task?.status === 'active' &&
      task.current_attempt_no === run.attempt_no &&
      (attempt?.state === 'starting' || attempt?.state === 'running');
  }
  if (run.state !== 'queued' || !current) {
    if (run.state === 'queued') {
      await endRunInTx(tx, { runId, outcome: 'failed', error: 'superseded' });
    }
    return { status: 'superseded' };
  }

  // Q3 on #36: read-only is fixed when the request is posted, but control can change while it waits.
  // A reply run whose requester is no longer the effective controller is read-only from here on
  // (the run, its request and so its tool grant), whatever the router decided at mention time.
  let runRow = run;
  if (!run.read_only && !run.task_id && request) {
    // Lock the room first: a lease accept then cannot commit between this controller read and the
    // generation `loadSnapshot` reads below (READ COMMITTED), so the run is read-only or stale-free.
    await tx.selectFrom('room').select('id').where('id', '=', run.room_id).forUpdate().execute();
    const controller = await controllerOf(tx, run.room_id);
    if (controller !== run.acting_for_principal_id) {
      runRow = { ...run, read_only: true };
      await tx.updateTable('run').set({ read_only: true }).where('id', '=', runId).execute();
      await tx
        .updateTable('reply_request')
        .set({ read_only: true })
        .where('id', '=', request.id)
        .execute();
    }
  }
  const loaded = await loadSnapshot(
    tx,
    runRow,
    request?.message_id ?? null,
    options.tokenBudget ?? DEFAULT_CONTEXT_TOKENS,
    run.task_id ?? undefined,
    run.attempt_no,
  );
  const compiled = compile(loaded.snapshot);
  if (!compiled.ok) {
    await endRunInTx(tx, { runId, outcome: 'failed', error: compiled.error });
    return { status: 'failed', error: compiled.error };
  }

  const { token, hash } = mintRunToken();
  await tx
    .updateTable('run')
    .set({
      state: 'starting',
      token_hash: hash,
      tool_grant: loaded.toolGrant,
      control_generation: loaded.controlGeneration,
      started_at: new Date(),
    })
    .where('id', '=', runId)
    .execute();
  await tx
    .insertInto('manifest')
    .values({
      run_id: runId,
      workspace_id: run.workspace_id,
      audience_principal_ids: loaded.snapshot.audiencePrincipalIds as string[],
      sources: JSON.stringify(compiled.sources),
      decision_revision_ids: compiled.decisionRevisionIds,
      publication_ids: compiled.publicationIds,
      digest: compiled.digest,
      context: compiled.context,
      token_budget: compiled.tokenBudget,
    })
    .execute();
  if (run.task_id) {
    await clearTaskStale(tx, {
      workspaceId: run.workspace_id,
      roomId: run.room_id,
      taskId: run.task_id,
      agentPrincipalId: run.agent_principal_id,
      decisionRevisionIds: compiled.decisionRevisionIds,
    });
  }
  if (request) {
    const running = await tx
      .updateTable('reply_request')
      .set({ state: 'running' })
      .where('id', '=', request.id)
      .returningAll()
      .executeTakeFirstOrThrow();
    await emitReplyRequestEvent(tx, running, run.agent_principal_id, run.agent_principal_id);
    await refreshQueuedPositions(tx, running.room_id, running.agent_principal_id);
  }
  await appendEvent(tx, {
    workspaceId: run.workspace_id,
    roomId: run.room_id,
    kind: 'run.starting',
    subjectKind: 'run',
    subjectId: runId,
    actorPrincipalId: run.agent_principal_id,
    realPrincipalId: run.agent_principal_id,
    payload: { runId },
  });
  const wall = options.wallClockSeconds ?? DEFAULT_WALL_CLOCK_SECONDS;
  await enqueue(tx, {
    lane: 'worker',
    kind: 'run.watchdog',
    workspaceId: run.workspace_id,
    payload: { runId },
    dedupeKey: `run.watchdog:${runId}`,
    runAt: new Date(Date.now() + wall * 1000),
  });
  const definition = await tx
    .selectFrom('agent_definition')
    .select('model_route')
    .where('id', '=', run.agent_definition_id)
    .executeTakeFirstOrThrow();
  return {
    status: 'claimed',
    runId,
    token,
    context: compiled.context,
    modelRoute: definition.model_route,
    workspaceId: run.workspace_id,
    roomId: run.room_id,
    agentPrincipalId: run.agent_principal_id,
    toolGrant: loaded.toolGrant,
  };
}

/**
 * 05 Task, ruling 8 on #37: `task.stale` clears when a new run manifest for the task holds only
 * approved heads. The task row is already locked; a manifest with any other revision leaves it set.
 */
async function clearTaskStale(
  tx: Tx,
  input: {
    workspaceId: string;
    roomId: string;
    taskId: string;
    agentPrincipalId: string;
    decisionRevisionIds: readonly string[];
  },
): Promise<void> {
  const ids = [...input.decisionRevisionIds];
  const cleared = await tx
    .updateTable('task')
    .set({ stale: false, version: sql`version + 1`, updated_at: sql`now()` })
    .where('id', '=', input.taskId)
    .where('stale', '=', true)
    .where(
      sql<boolean>`NOT EXISTS (SELECT 1 FROM decision_revision dr WHERE dr.id = ANY(${ids}::uuid[]) AND dr.status <> 'approved')`,
    )
    .returning('id')
    .executeTakeFirst();
  if (!cleared) return;
  await appendEvent(tx, {
    workspaceId: input.workspaceId,
    roomId: input.roomId,
    kind: 'task.updated',
    subjectKind: 'task',
    subjectId: input.taskId,
    actorPrincipalId: input.agentPrincipalId,
    realPrincipalId: input.agentPrincipalId,
    payload: { taskId: input.taskId, stale: false },
  });
}
