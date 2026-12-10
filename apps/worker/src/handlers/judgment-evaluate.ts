import { JudgmentEvaluatePayload } from '@koinos/contracts';
import { evaluateJudgment, type SystemOneClient } from '@koinos/core';
import type { JobHandler } from './index.js';

/** `judgment.evaluate` `{op, subjectKind, subjectId}` (08 §8). Idempotent through the digest cache (INV-24). */
export function judgmentEvaluateHandler(client: SystemOneClient): JobHandler {
  return async ({ db, job }) => {
    const payload = JudgmentEvaluatePayload.safeParse(job.payload);
    if (!payload.success) return;
    await evaluateJudgment(db, client, payload.data);
  };
}
