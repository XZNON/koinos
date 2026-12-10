import { z } from 'zod';

/** `job.lane`: `web` jobs need internet egress (connectors); everything else runs in `worker`. */
export const JobLane = z.enum(['web', 'worker']);
export type JobLane = z.infer<typeof JobLane>;

/** Job kinds of 04 and the lane each belongs to. Append-only; `noop` is the worker heartbeat check (S0). */
export const JOB_LANE_OF_KIND = {
  'run.start': 'worker',
  'run.watchdog': 'worker',
  'reply_request.resume': 'worker',
  'attempt.lease_expiry': 'worker',
  'attempt.revoke_runs': 'worker',
  'handoff.expiry': 'worker',
  'handoff.resume': 'worker',
  'judgment.evaluate': 'worker',
  'notification.expire': 'worker',
  noop: 'worker',
  'action.reconcile': 'web',
  'action.dispatch_timeout': 'web',
} as const satisfies Record<string, JobLane>;

export const JobKind = z.enum(
  Object.keys(JOB_LANE_OF_KIND) as [
    keyof typeof JOB_LANE_OF_KIND,
    ...(keyof typeof JOB_LANE_OF_KIND)[],
  ],
);
export type JobKind = z.infer<typeof JobKind>;
