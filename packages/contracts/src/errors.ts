import { z } from 'zod';

/** Error codes of 06 §Conventions, shared with MCP. Append-only. */
export const ErrorCode = z.enum([
  'validation_failed',
  'unauthenticated',
  'csrf_failed',
  'forbidden',
  'installation_revoked',
  'forge_invocation_required',
  'not_found',
  'conflict',
  'stale_generation',
  'head_moved',
  'idempotency_mismatch',
  'already_linked',
  'limit_exceeded',
  'fenced',
  'connector_unavailable',
  'rate_limited',
  'spend_ceiling_reached',
  'kill_switch',
  'provider_unavailable',
  'internal',
]);
export type ErrorCode = z.infer<typeof ErrorCode>;

/** HTTP status of each code (06 §Conventions). */
export const ERROR_HTTP_STATUS: Readonly<Record<ErrorCode, number>> = {
  validation_failed: 400,
  unauthenticated: 401,
  csrf_failed: 403,
  forbidden: 403,
  installation_revoked: 403,
  forge_invocation_required: 403,
  not_found: 404,
  conflict: 409,
  stale_generation: 409,
  head_moved: 409,
  idempotency_mismatch: 409,
  already_linked: 409,
  limit_exceeded: 409,
  fenced: 409,
  connector_unavailable: 422,
  rate_limited: 429,
  spend_ceiling_reached: 429,
  kill_switch: 503,
  provider_unavailable: 503,
  internal: 500,
};

/** `{ "error": { "code", "message", "details"? } }`. `message` is safe to show to the actor. */
export const ErrorEnvelope = z.object({
  error: z.object({
    code: ErrorCode,
    message: z.string(),
    details: z.record(z.string(), z.unknown()).optional(),
  }),
});
export type ErrorEnvelope = z.infer<typeof ErrorEnvelope>;
