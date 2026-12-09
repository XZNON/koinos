import type { JobKind } from '@koinos/contracts';
import type { Db, JobRow } from '@koinos/db';
import { noop } from './noop.js';

export interface JobContext {
  db: Db;
  job: JobRow;
}

/** Handlers are idempotent: a job can run again after a crash (INV-24). */
export type JobHandler = (ctx: JobContext) => Promise<void>;

/** Append-only registry (11, shared-file rules): each slice registers the kinds it owns. */
export const handlers: Partial<Record<JobKind, JobHandler>> = {
  noop,
};
