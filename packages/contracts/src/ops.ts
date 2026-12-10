import { z } from 'zod';
import { JobLane } from './jobs.js';

/** `GET /ops/summary?days=7` (06). */
export const OpsSummaryQuery = z.object({
  days: z.coerce.number().int().min(1).max(31).default(7),
});
export type OpsSummaryQuery = z.infer<typeof OpsSummaryQuery>;

/**
 * The admin's workspace only (DN-18, ruling 12 on #23): spend amounts are the workspace's own;
 * the global ceiling shows a state and never an amount, so other workspaces' use stays hidden.
 * Money is micro-USD.
 */
export const OpsSummaryDto = z.object({
  spend: z.array(
    z.object({
      day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      ceiling: z.number().int().nonnegative(),
      spent: z.number().int().nonnegative(),
      reserved: z.number().int().nonnegative(),
    }),
  ),
  globalSpend: z.object({ state: z.enum(['ok', 'reached']) }),
  /** One entry per lane, for this workspace's jobs. */
  jobs: z.array(
    z.object({
      lane: JobLane,
      queued: z.number().int().nonnegative(),
      oldestQueuedAgeS: z.number().int().nonnegative().nullable(),
      dead: z.number().int().nonnegative(),
    }),
  ),
  runs: z.object({
    failedLast24h: z.number().int().nonnegative(),
    pausedProvider: z.number().int().nonnegative(),
    byError: z.record(z.string(), z.number().int().nonnegative()),
  }),
  killSwitch: z.boolean(),
});
export type OpsSummaryDto = z.infer<typeof OpsSummaryDto>;
