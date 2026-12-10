import { JobLane, type OpsSummaryDto } from '@koinos/contracts';
import type { Db } from '@koinos/db';
import { sql } from 'kysely';
import type { Actor } from '../authz/actor.js';
import { check } from '../authz/check.js';

const num = (v: unknown): number => Number(v ?? 0);

export interface JobLaneStat {
  lane: JobLane;
  queued: number;
  oldestQueuedAgeS: number | null;
  dead: number;
}

/** Queue stats per lane, always one entry per lane; `workspaceId` null counts every job. */
export async function jobLaneStats(
  db: Db,
  workspaceId: string | null,
  now: Date,
): Promise<JobLaneStat[]> {
  const rows = await db
    .selectFrom('job')
    .select([
      'lane',
      sql<string>`count(*) FILTER (WHERE state = 'queued')`.as('queued'),
      sql<string>`count(*) FILTER (WHERE state = 'dead')`.as('dead'),
      sql<Date | null>`min(run_at) FILTER (WHERE state = 'queued')`.as('oldest'),
    ])
    .$if(workspaceId !== null, (q) => q.where('workspace_id', '=', workspaceId as string))
    .groupBy('lane')
    .execute();
  return JobLane.options.map((lane) => {
    const row = rows.find((r) => r.lane === lane);
    const oldest = row?.oldest ? new Date(row.oldest) : null;
    return {
      lane,
      queued: num(row?.queued),
      oldestQueuedAgeS: oldest
        ? Math.max(0, Math.floor((now.getTime() - oldest.getTime()) / 1000))
        : null,
      dead: num(row?.dead),
    };
  });
}

/** Failed runs in the last 24 h by error, and runs paused now; `workspaceId` null counts every run. */
export async function runStats(
  db: Db,
  workspaceId: string | null,
  now: Date,
): Promise<OpsSummaryDto['runs']> {
  const since = new Date(now.getTime() - 24 * 3600 * 1000);
  const failed = await db
    .selectFrom('run')
    .select(['error', sql<string>`count(*)`.as('n')])
    .where('state', '=', 'failed')
    .where('ended_at', '>=', since)
    .$if(workspaceId !== null, (q) => q.where('workspace_id', '=', workspaceId as string))
    .groupBy('error')
    .execute();
  const paused = await db
    .selectFrom('run')
    .select(sql<string>`count(*)`.as('n'))
    .where('state', '=', 'paused_provider')
    .$if(workspaceId !== null, (q) => q.where('workspace_id', '=', workspaceId as string))
    .executeTakeFirst();
  const byError: Record<string, number> = {};
  let total = 0;
  for (const row of failed) {
    byError[row.error ?? 'unknown'] = num(row.n);
    total += num(row.n);
  }
  return { failedLast24h: total, pausedProvider: num(paused?.n), byError };
}

/**
 * `GET /ops/summary` (06, DN-18): a workspace admin sees their own workspace's spend, jobs and
 * runs. The global ceiling is only a state (ruling 12 on #23). `ops.read` is the admin check.
 */
export async function opsSummary(
  db: Db,
  actor: Actor,
  input: { days: number; killSwitch: boolean; now?: Date },
): Promise<OpsSummaryDto> {
  check(actor, 'ops.read', { kind: 'workspace', workspaceId: actor.workspaceId });
  const now = input.now ?? new Date();
  const spend = await sql<{ day: string; ceiling: string; spent: string; reserved: string }>`
    SELECT to_char(day, 'YYYY-MM-DD') AS day, ceiling_microusd AS ceiling,
           spent_microusd AS spent, reserved_microusd AS reserved
    FROM spend_day
    WHERE scope = ${`ws:${actor.workspaceId}`}
      AND day > (${now.toISOString().slice(0, 10)}::date - ${input.days}::int)
    ORDER BY day DESC`.execute(db);
  const global = await sql<{ ceiling: string; used: string }>`
    SELECT ceiling_microusd AS ceiling, reserved_microusd + spent_microusd AS used
    FROM spend_day WHERE scope = 'global' AND day = ${now.toISOString().slice(0, 10)}::date`.execute(
    db,
  );
  const g = global.rows[0];
  return {
    spend: spend.rows.map((r) => ({
      day: r.day,
      ceiling: num(r.ceiling),
      spent: num(r.spent),
      reserved: num(r.reserved),
    })),
    globalSpend: { state: g && num(g.used) >= num(g.ceiling) ? 'reached' : 'ok' },
    jobs: await jobLaneStats(db, actor.workspaceId, now),
    runs: await runStats(db, actor.workspaceId, now),
    killSwitch: input.killSwitch,
  };
}
