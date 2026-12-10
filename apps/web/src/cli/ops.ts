import {
  jobLaneStats,
  listDeadJobs,
  retryDeadJob,
  runStats,
  spendRowsForDay,
  unknownActionCount,
} from '@koinos/core';
import { createDb } from '@koinos/db';
import { requireEnv, requireOption, type CliCommand } from './util.js';

/**
 * `koinos ops status` (06, 12 §4): today's spend against the ceiling per scope, queue size and
 * oldest age per lane, dead jobs, failed runs in 24 h and actions whose send outcome is unknown.
 * Prints IDs and numbers only, never an env value.
 */
export const opsStatusCommand: CliCommand = async (_args, io) => {
  const handle = createDb(requireEnv(io, 'DATABASE_URL'), { max: 1 });
  try {
    const now = new Date();
    const today = now.toISOString().slice(0, 10);
    for (const r of await spendRowsForDay(handle.db, today)) {
      io.stdout(
        `spend ${r.scope} spent=${r.spent} reserved=${r.reserved} ceiling=${r.ceiling} micro-USD`,
      );
    }
    for (const j of await jobLaneStats(handle.db, null, now)) {
      io.stdout(
        `jobs ${j.lane} queued=${j.queued} oldestQueuedAgeS=${j.oldestQueuedAgeS ?? '-'} dead=${j.dead}`,
      );
    }
    const runs = await runStats(handle.db, null, now);
    io.stdout(`runs failedLast24h=${runs.failedLast24h} pausedProvider=${runs.pausedProvider}`);
    for (const [error, n] of Object.entries(runs.byError)) io.stdout(`runs error ${error}=${n}`);
    io.stdout(`actions unknown=${await unknownActionCount(handle.db)}`);
  } finally {
    await handle.destroy();
  }
};

/**
 * `koinos ops jobs` lists dead jobs (ID, kind, lane); `koinos ops jobs --retry <id>` puts one
 * back to `queued`. A job that is not dead is refused with a non-zero exit.
 */
export const opsJobsCommand: CliCommand = async ({ values }, io) => {
  const handle = createDb(requireEnv(io, 'DATABASE_URL'), { max: 1 });
  try {
    if (values.retry !== undefined) {
      const id = requireOption(values, 'retry');
      await retryDeadJob(handle.db, id);
      io.stdout(`job ${id} queued`);
      return;
    }
    for (const job of await listDeadJobs(handle.db)) io.stdout(`${job.id} ${job.kind} ${job.lane}`);
  } finally {
    await handle.destroy();
  }
};
