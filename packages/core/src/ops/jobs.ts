import type { Db } from '@koinos/db';
import { sql } from 'kysely';
import { KoinosError } from '../errors.js';

export interface SpendRow {
  scope: string;
  spent: number;
  reserved: number;
  ceiling: number;
}

/** Every scope's spend for one UTC day (`YYYY-MM-DD`); operator CLI only, never an API (DN-18). */
export async function spendRowsForDay(db: Db, day: string): Promise<SpendRow[]> {
  const rows = await sql<{ scope: string; spent: string; reserved: string; ceiling: string }>`
    SELECT scope, spent_microusd AS spent, reserved_microusd AS reserved, ceiling_microusd AS ceiling
    FROM spend_day WHERE day = ${day}::date ORDER BY scope`.execute(db);
  return rows.rows.map((r) => ({
    scope: r.scope,
    spent: Number(r.spent),
    reserved: Number(r.reserved),
    ceiling: Number(r.ceiling),
  }));
}

export interface DeadJob {
  id: string;
  kind: string;
  lane: string;
}

/** Dead jobs, newest first: IDs, kinds and lanes only (no payload, no error text). */
export async function listDeadJobs(db: Db, limit = 50): Promise<DeadJob[]> {
  return db
    .selectFrom('job')
    .select(['id', 'kind', 'lane'])
    .where('state', '=', 'dead')
    .orderBy('created_at', 'desc')
    .limit(limit)
    .execute();
}

/** `dead` to `queued`, due now, attempts reset. Any other state is a `conflict`. */
export async function retryDeadJob(db: Db, id: string): Promise<void> {
  const row = await db
    .updateTable('job')
    .set({ state: 'queued', run_at: new Date(), attempts: 0, locked_until: null })
    .where('id', '=', id)
    .where('state', '=', 'dead')
    .returning('id')
    .executeTakeFirst();
  if (!row) throw new KoinosError('conflict', 'Only a dead job can be retried');
}

/** Global counts for `ops status`: actions whose send outcome is `unknown`. */
export async function unknownActionCount(db: Db): Promise<number> {
  const row = await db
    .selectFrom('action')
    .select((eb) => eb.fn.countAll<string>().as('n'))
    .where('state', '=', 'unknown')
    .executeTakeFirst();
  return Number(row?.n ?? 0);
}
