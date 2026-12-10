import type { JobKind } from '@koinos/contracts';
import type { Db, JobRow } from '@koinos/db';
import type { SystemOneClient } from '@koinos/core';
import { attemptLeaseExpiryHandler } from './attempt-lease-expiry.js';
import { attemptRevokeRunsHandler } from './attempt-revoke-runs.js';
import { handoffExpiryHandler } from './handoff-expiry.js';
import { handoffResumeHandler } from './handoff-resume.js';
import { judgmentEvaluateHandler } from './judgment-evaluate.js';
import { noop } from './noop.js';
import { replyRequestResumeHandler } from './reply-request-resume.js';
import { runStartHandler, type RunStartDeps } from './run-start.js';
import { runWatchdogHandler, type RunWatchdogDeps } from './run-watchdog.js';

export interface JobContext {
  db: Db;
  job: JobRow;
}

/** Handlers are idempotent: a job can run again after a crash (INV-24). */
export type JobHandler = (ctx: JobContext) => Promise<void>;

/** Append-only registry (11, shared-file rules): each slice registers the kinds it owns. */
export const handlers: Partial<Record<JobKind, JobHandler>> = {
  noop,
  'reply_request.resume': replyRequestResumeHandler,
  'handoff.expiry': handoffExpiryHandler,
  'handoff.resume': handoffResumeHandler,
  'attempt.lease_expiry': attemptLeaseExpiryHandler,
  'attempt.revoke_runs': attemptRevokeRunsHandler,
};

/** What the run handlers need; `main.ts` and the tests build it. */
export type RunHandlerDeps = RunStartDeps & RunWatchdogDeps & { systemOne?: SystemOneClient };

/** The default registry plus the handlers that need a supervisor (run.start, run.watchdog). */
export function buildHandlers(deps: RunHandlerDeps): Partial<Record<JobKind, JobHandler>> {
  return {
    ...handlers,
    'run.start': runStartHandler(deps),
    'run.watchdog': runWatchdogHandler(deps),
    ...(deps.systemOne ? { 'judgment.evaluate': judgmentEvaluateHandler(deps.systemOne) } : {}),
  };
}
