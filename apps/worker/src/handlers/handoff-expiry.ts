import { expireHandoff } from '@koinos/core';
import type { JobHandler } from './index.js';

/** `handoff.expiry` `{handoffId, which}` (08 §8). Idempotent: `expireHandoff` guards state and time (INV-24). */
export const handoffExpiryHandler: JobHandler = async ({ db, job }) => {
  const payload = job.payload as { handoffId?: string; which?: string } | null;
  if (!payload?.handoffId || (payload.which !== 'offer' && payload.which !== 'lease')) return;
  await expireHandoff(db, payload.handoffId, payload.which);
};
