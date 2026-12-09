import { ERROR_HTTP_STATUS, type ErrorCode, type ErrorEnvelope } from '@koinos/contracts';
import { isKoinosError } from '@koinos/core';
import type { FastifyError, FastifyInstance } from 'fastify';
import { ZodError } from 'zod';

export function envelope(
  code: ErrorCode,
  message: string,
  details?: Record<string, unknown>,
): ErrorEnvelope {
  return { error: { code, message, ...(details ? { details } : {}) } };
}

/** An error raised by the web layer itself (auth, CSRF, rate limit) with a 06 code. */
export class HttpError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly headers: Record<string, string> = {},
  ) {
    super(message);
    this.name = 'HttpError';
  }
}

/**
 * Maps every failure to the 06 envelope. `internal` responses log only the request ID, never a
 * body or the error message (12 §6).
 */
export function registerErrorHandling(app: FastifyInstance): void {
  app.setErrorHandler((err: FastifyError | Error, req, reply) => {
    if (err instanceof HttpError) {
      return reply
        .headers(err.headers)
        .code(ERROR_HTTP_STATUS[err.code])
        .send(envelope(err.code, err.message));
    }
    if (isKoinosError(err)) {
      const wait = err.details?.retryAfterSeconds;
      if (err.code === 'rate_limited' && typeof wait === 'number') {
        void reply.header('Retry-After', String(wait));
      }
      return reply.code(err.httpStatus).send(envelope(err.code, err.message, err.details));
    }
    if (err instanceof ZodError) {
      return reply.code(400).send(
        envelope('validation_failed', 'The request is not valid', {
          issues: err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
        }),
      );
    }
    const validation = (err as FastifyError).validation;
    if (validation) {
      return reply.code(400).send(
        envelope('validation_failed', 'The request is not valid', {
          issues: validation.map((v) => ({
            path: v.instancePath.replace(/^\//, '').replace(/\//g, '.'),
            message: v.message ?? 'invalid',
          })),
        }),
      );
    }
    const status = (err as FastifyError).statusCode;
    if (typeof status === 'number' && status >= 400 && status < 500) {
      return reply.code(400).send(envelope('validation_failed', 'The request could not be read'));
    }
    req.log.error({ reqId: req.id }, 'unhandled error');
    return reply.code(500).send(envelope('internal', 'Something went wrong'));
  });
  app.setNotFoundHandler((_req, reply) => reply.code(404).send(envelope('not_found', 'Not found')));
}
