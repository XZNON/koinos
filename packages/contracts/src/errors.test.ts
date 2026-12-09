import { describe, expect, it } from 'vitest';
import { ERROR_HTTP_STATUS, ErrorCode, ErrorEnvelope } from './errors.js';

// 06 §Conventions, Errors table. Written out by hand so a drift in the module fails here.
const SPEC: Record<string, number> = {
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

describe('ErrorCode', () => {
  it('equals the 20 codes of 06 and no others', () => {
    expect([...ErrorCode.options].sort()).toEqual(Object.keys(SPEC).sort());
    expect(ErrorCode.options).toHaveLength(20);
  });

  it('maps every code to its HTTP status', () => {
    for (const code of ErrorCode.options) {
      expect(ERROR_HTTP_STATUS[code]).toBe(SPEC[code]);
    }
  });
});

describe('ErrorEnvelope', () => {
  it('accepts { error: { code, message, details? } }', () => {
    expect(
      ErrorEnvelope.parse({
        error: { code: 'conflict', message: 'x', details: { current: { state: 'done' } } },
      }),
    ).toBeTruthy();
    expect(ErrorEnvelope.safeParse({ error: { code: 'nope', message: 'x' } }).success).toBe(false);
    expect(ErrorEnvelope.safeParse({ error: { code: 'internal' } }).success).toBe(false);
  });
});
