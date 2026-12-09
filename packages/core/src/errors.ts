import { ERROR_HTTP_STATUS, type ErrorCode } from '@koinos/contracts';

/**
 * A use case failure with a 06 error code. `message` is safe to show to the actor, so it never
 * names a resource the actor may not know about.
 */
export class KoinosError extends Error {
  readonly code: ErrorCode;
  readonly details: Record<string, unknown> | undefined;

  constructor(code: ErrorCode, message: string, details?: Record<string, unknown>) {
    super(message);
    this.name = 'KoinosError';
    this.code = code;
    this.details = details;
  }

  get httpStatus(): number {
    return ERROR_HTTP_STATUS[this.code];
  }
}

export function isKoinosError(err: unknown, code?: ErrorCode): err is KoinosError {
  return err instanceof KoinosError && (code === undefined || err.code === code);
}
