import { resumeSkippedTask } from '@koinos/core';
import type { JobHandler } from './index.js';

/** `handoff.resume` `{taskId}`: retries a task whose resume a settling transfer skipped (08 §8). Idempotent. */
export const handoffResumeHandler: JobHandler = async ({ db, job }) => {
  const payload = job.payload as { taskId?: string } | null;
  if (!payload?.taskId) return;
  await resumeSkippedTask(db, payload.taskId);
};
