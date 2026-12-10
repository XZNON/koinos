import { dispatchTimeout } from '@koinos/core';
import type { JobHandler } from '../loop.js';

/** `action.dispatch_timeout` (INV-17): a send still `dispatching` after 60 s becomes `unknown`. */
export const actionDispatchTimeout: JobHandler = async (job, { db }) => {
  const payload = job.payload as { action_id?: unknown };
  if (typeof payload.action_id === 'string') await dispatchTimeout(db, payload.action_id);
};
