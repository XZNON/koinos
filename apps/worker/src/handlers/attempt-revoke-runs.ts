import { revokeAttemptRuns } from '@koinos/core';
import type { JobHandler } from './index.js';

/**
 * `attempt.revoke_runs` `{task_id, attempt_no}` (INV-20, INV-30): enqueued by a person's stop when a
 * live run was held by another transaction and could not be revoked inline. Revokes the token of
 * every live run of the stopping attempt, so the supervisor stops its process. Idempotent.
 */
export const attemptRevokeRunsHandler: JobHandler = async ({ db, job }) => {
  const payload = job.payload as { task_id?: string; attempt_no?: number } | null;
  // A malformed job fails loudly (the jobs table records it, `ops jobs` shows it); a silent return
  // would leave a stopped agent's token live.
  if (!payload?.task_id || typeof payload.attempt_no !== 'number') {
    throw new Error('attempt.revoke_runs needs task_id and attempt_no');
  }
  await revokeAttemptRuns(db, payload.task_id, payload.attempt_no);
};
