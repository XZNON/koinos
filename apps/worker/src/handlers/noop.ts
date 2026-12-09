import type { JobHandler } from './index.js';

/** The worker's liveness check: does nothing and succeeds. */
export const noop: JobHandler = async () => {};
