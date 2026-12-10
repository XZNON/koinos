import { withTx, type Db } from '@koinos/db';
import { sql } from 'kysely';

export type SpendScope = 'global' | 'workspace' | 'run';

export interface Ceilings {
  workspaceMicrousd: number;
  globalMicrousd: number;
}

export interface ReserveInput {
  workspaceId: string;
  /** `null` for a call that belongs to no run (System One): only `spend_day` is touched. */
  runId: string | null;
  estimateMicrousd: number;
  /** UTC day `YYYY-MM-DD` of the reservation; settle uses the same day. */
  day: string;
  ceilings: Ceilings;
}

export interface Reservation {
  workspaceId: string;
  runId: string | null;
  estimateMicrousd: number;
  day: string;
}

export type ReserveResult =
  { ok: true; reservation: Reservation } | { ok: false; scope: SpendScope };

export const utcDay = (now: Date): string => now.toISOString().slice(0, 10);

const wsScope = (workspaceId: string): string => `ws:${workspaceId}`;

/**
 * Reserves an estimate against the global ceiling, the workspace ceiling and the run budget in one
 * transaction (08 §5 step 5, INV-28). Each is a conditional UPDATE, so under READ COMMITTED the
 * row lock re-checks the bound and concurrent reservations cannot overshoot. Rows are touched in
 * a fixed order (global, workspace, run) so they cannot deadlock. The first bound that does not
 * fit refuses the call, and nothing is changed.
 */
export async function reserve(db: Db, input: ReserveInput): Promise<ReserveResult> {
  const { workspaceId, runId, estimateMicrousd: est, day } = input;
  const scopes: [string, SpendScope, number][] = [
    ['global', 'global', input.ceilings.globalMicrousd],
    [wsScope(workspaceId), 'workspace', input.ceilings.workspaceMicrousd],
  ];
  try {
    return await withTx(db, async (tx): Promise<ReserveResult> => {
      for (const [scope, , ceiling] of scopes) {
        await sql`INSERT INTO spend_day (scope, day, ceiling_microusd) VALUES (${scope}, ${day}::date, ${ceiling})
          ON CONFLICT (scope, day) DO NOTHING`.execute(tx);
      }
      for (const [scope, name] of scopes) {
        const res = await sql`UPDATE spend_day SET reserved_microusd = reserved_microusd + ${est}
          WHERE scope = ${scope} AND day = ${day}::date
            AND reserved_microusd + spent_microusd + ${est} <= ceiling_microusd
          RETURNING scope`.execute(tx);
        if (res.rows.length === 0) throw new Refused(name);
      }
      if (runId !== null) {
        const run = await sql`UPDATE run SET reserved_microusd = reserved_microusd + ${est}
          WHERE id = ${runId} AND spent_microusd + reserved_microusd + ${est} <= budget_microusd
          RETURNING id`.execute(tx);
        if (run.rows.length === 0) throw new Refused('run');
      }
      return { ok: true, reservation: { workspaceId, runId, estimateMicrousd: est, day } };
    });
  } catch (err) {
    // The throw rolled the transaction back, so the earlier scopes changed nothing.
    if (err instanceof Refused) return { ok: false, scope: err.scope };
    throw err;
  }
}

class Refused extends Error {
  constructor(readonly scope: SpendScope) {
    super('refused');
  }
}

/**
 * Settles a reservation with the actual cost: `reserved -= estimate`, `spent += actual`, on the
 * day the reservation used, then the run's totals. An actual above the estimate is recorded as is;
 * the next reservation is then refused (ruling 3 on #23).
 */
export async function settle(db: Db, r: Reservation, actualMicrousd: number): Promise<void> {
  await withTx(db, async (tx) => {
    for (const scope of ['global', wsScope(r.workspaceId)]) {
      await sql`UPDATE spend_day
        SET reserved_microusd = GREATEST(reserved_microusd - ${r.estimateMicrousd}, 0),
            spent_microusd = spent_microusd + ${actualMicrousd}
        WHERE scope = ${scope} AND day = ${r.day}::date`.execute(tx);
    }
    if (r.runId === null) return;
    await sql`UPDATE run
      SET reserved_microusd = GREATEST(reserved_microusd - ${r.estimateMicrousd}, 0),
          spent_microusd = spent_microusd + ${actualMicrousd}
      WHERE id = ${r.runId}`.execute(tx);
  });
}

/**
 * Sets today's ceiling for `global` or `ws:<id>` (12 §4 `spend set`). A value below what is
 * already reserved plus spent is refused; later days take the environment value.
 */
export async function setTodayCeiling(
  db: Db,
  scope: string,
  microusd: number,
  now: Date,
): Promise<void> {
  const res = await sql`INSERT INTO spend_day (scope, day, ceiling_microusd)
    VALUES (${scope}, ${utcDay(now)}::date, ${microusd})
    ON CONFLICT (scope, day) DO UPDATE SET ceiling_microusd = EXCLUDED.ceiling_microusd
    WHERE spend_day.reserved_microusd + spend_day.spent_microusd <= EXCLUDED.ceiling_microusd
    RETURNING scope`.execute(db);
  if (res.rows.length === 0) throw new Error('Ceiling is below what is already reserved and spent');
}

/**
 * Boot sweep (ruling 5 on #23): `web` is the only gateway process, so no reservation survives a
 * restart; releases every reservation of the current UTC day and of runs.
 */
export async function clearStaleReservations(db: Db, now: Date): Promise<void> {
  await withTx(db, async (tx) => {
    await sql`UPDATE spend_day SET reserved_microusd = 0
      WHERE day = ${utcDay(now)}::date AND reserved_microusd <> 0`.execute(tx);
    await sql`UPDATE run SET reserved_microusd = 0 WHERE reserved_microusd <> 0`.execute(tx);
  });
}
