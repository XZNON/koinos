import type { ErrorCode } from '@koinos/contracts';

/** A gateway refusal with a 06 code; the web route turns it into the envelope. */
export class GatewayError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'GatewayError';
  }
}
