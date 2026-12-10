import { expireLease } from '@koinos/core';
import type { JobHandler } from './index.js';

/**
 * `attempt.lease_expiry` `{task_id, attempt_no}` (08 §8, INV-21). Idempotent: `expireLease` locks
 * task then attempt and changes nothing for an attempt that already ended or is no longer current;
 * a lease renewed past now re-arms this job's own claim instead of fencing.
 */
export const attemptLeaseExpiryHandler: JobHandler = async ({ db, job }) => {
  const payload = job.payload as { task_id?: string; attempt_no?: number } | null;
  if (!payload?.task_id || typeof payload.attempt_no !== 'number') return;
  await expireLease(
    db,
    { taskId: payload.task_id, attemptNo: payload.attempt_no },
    new Date(),
    job,
  );
};
