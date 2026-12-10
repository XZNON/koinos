import type { JobHandler } from '../loop.js';
import { actionDispatchTimeout } from './action-dispatch-timeout.js';
import { actionReconcile } from './action-reconcile.js';

/** The `web` lane's handlers by job kind. Append-only (11, shared-file rules). */
export const WEB_HANDLERS: Readonly<Record<string, JobHandler>> = {
  'action.reconcile': actionReconcile,
  'action.dispatch_timeout': actionDispatchTimeout,
};
