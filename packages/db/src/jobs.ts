import type { JobKind, JobLane } from '@koinos/contracts';
import { sql, type Selectable } from 'kysely';
import type { Db } from './client.js';
import type { Job } from './schema.js';
import { withTx } from './tx.js';

export type JobRow = Selectable<Job>;

/** Default time a claimed job stays locked before it is returned to the queue. */
export const DEFAULT_LOCK_SECONDS = 60;

export interface EnqueueInput {
  lane: JobLane;
  kind: JobKind;
  workspaceId?: string;
  payload?: Record<string, unknown>;
  /** A job with an existing `dedupe_key` is not created again (INV-24). */
  dedupeKey?: string;
  runAt?: Date;
  maxAttempts?: number;
}

/**
 * Inserts a job. Call it with the transaction that commits the state change that needs the job,
 * so both commit or neither does (INV-23). A repeated `dedupeKey` returns the existing job.
 */
export async function enqueue(
  db: Db,
  input: EnqueueInput,
): Promise<{ id: string; created: boolean }> {
  const inserted = await db
    .insertInto('job')
    .values({
      lane: input.lane,
      kind: input.kind,
      workspace_id: input.workspaceId ?? null,
      payload: JSON.stringify(input.payload ?? {}),
      dedupe_key: input.dedupeKey ?? null,
      ...(input.runAt ? { run_at: input.runAt } : {}),
      ...(input.maxAttempts !== undefined ? { max_attempts: input.maxAttempts } : {}),
    })
    .onConflict((oc) => oc.column('dedupe_key').doNothing())
    .returning('id')
    .executeTakeFirst();
  if (inserted) return { id: inserted.id, created: true };

  if (input.dedupeKey === undefined) throw new Error('job insert returned no row');
  const existing = await db
    .selectFrom('job')
    .select('id')
    .where('dedupe_key', '=', input.dedupeKey)
    .executeTakeFirstOrThrow();
  return { id: existing.id, created: false };
}

/**
 * Claims up to `n` due jobs of `lane` in one short transaction (`FOR UPDATE SKIP LOCKED`) and
 * returns them; the caller does the work outside any lock. First, claimed jobs whose
 * `locked_until` has passed go back to `queued`, or to `dead` when they used their last attempt.
 */
export async function claim(
  db: Db,
  lane: JobLane,
  n: number,
  options: { lockSeconds?: number } = {},
): Promise<JobRow[]> {
  const lockSeconds = options.lockSeconds ?? DEFAULT_LOCK_SECONDS;
  return withTx(db, async (tx) => {
    await tx
      .updateTable('job')
      .set({
        state: sql<string>`CASE WHEN attempts >= max_attempts THEN 'dead' ELSE 'queued' END`,
        last_error: sql<string>`CASE WHEN attempts >= max_attempts THEN 'lock expired' ELSE last_error END`,
        locked_until: null,
      })
      .where('lane', '=', lane)
      .where('state', '=', 'claimed')
      .where('locked_until', '<', sql<Date>`now()`)
      .execute();

    return tx
      .updateTable('job')
      .set({
        state: 'claimed',
        attempts: sql<number>`attempts + 1`,
        locked_until: sql<Date>`now() + make_interval(secs => ${lockSeconds})`,
      })
      .where('id', 'in', (qb) =>
        qb
          .selectFrom('job')
          .select('id')
          .where('lane', '=', lane)
          .where('state', '=', 'queued')
          .where('run_at', '<=', sql<Date>`now()`)
          .orderBy('run_at')
          .orderBy('id')
          .limit(n)
          .forUpdate()
          .skipLocked(),
      )
      .returningAll()
      .execute();
  });
}

/** Marks a claimed job done. A job that is not claimed is left alone. */
export async function complete(db: Db, id: string): Promise<void> {
  await db
    .updateTable('job')
    .set({ state: 'done', locked_until: null })
    .where('id', '=', id)
    .where('state', '=', 'claimed')
    .execute();
}

/**
 * Records a failure of a claimed job: back to `queued` (after `retryDelaySeconds`), or `dead`
 * when `attempts` reached `max_attempts`. A job that is not claimed is left alone.
 */
export async function fail(
  db: Db,
  id: string,
  error: string,
  options: { retryDelaySeconds?: number } = {},
): Promise<void> {
  const delay = options.retryDelaySeconds ?? 0;
  await db
    .updateTable('job')
    .set({
      state: sql<string>`CASE WHEN attempts >= max_attempts THEN 'dead' ELSE 'queued' END`,
      last_error: error,
      locked_until: null,
      run_at: sql<Date>`now() + make_interval(secs => ${delay})`,
    })
    .where('id', '=', id)
    .where('state', '=', 'claimed')
    .execute();
}
