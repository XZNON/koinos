import rateLimit from '@fastify/rate-limit';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { HttpError } from '../errors.js';

export interface RateLimits {
  /** `/auth/sign-in` and `/invitations/*`, per IP and per email (06). */
  authPerMinute: number;
  /** Every other route, per principal. */
  principalPerMinute: number;
}

export const DEFAULT_RATE_LIMITS: RateLimits = { authPerMinute: 10, principalPerMinute: 300 };

type Check = (req: FastifyRequest) => Promise<void>;

export interface Limiters {
  /** Counts the request against its IP and, when the body names one, its email. */
  auth: (req: FastifyRequest, email: string | null) => Promise<void>;
  /** Counts the request against the verified principal, or its IP on public routes. */
  principal: Check;
}

/**
 * Builds the limiters on `@fastify/rate-limit` (in-memory store: one web process, 12 §1). They run
 * from the auth plugin's `preValidation` hook, so the parsed body is available for the per-email key. A
 * request over the limit fails with `rate_limited` and `Retry-After`.
 */
export async function createLimiters(app: FastifyInstance, limits: RateLimits): Promise<Limiters> {
  await app.register(rateLimit, { global: false, hook: 'preValidation' });
  const make = (max: number, key: (req: FastifyRequest) => string): Check => {
    const limit = app.createRateLimit({
      max,
      timeWindow: '1 minute',
      keyGenerator: key,
    });
    return async (req) => {
      const res = await limit(req);
      // @fastify/rate-limit 11.3.0 reports `isAllowed: false` for requests still under the limit
      // (it is only true on allow-list hits), so the decision is `isExceeded` or `isBanned`.
      if (!res.isAllowed && (res.isExceeded || res.isBanned)) {
        throw new HttpError('rate_limited', 'Too many requests. Try again shortly.', {
          'Retry-After': String(Math.max(1, res.ttlInSeconds)),
        });
      }
    };
  };
  const byIp = make(limits.authPerMinute, (req) => `ip:${req.ip}`);
  const byEmail = make(limits.authPerMinute, (req) => `email:${emailKey(req)}`);
  const byPrincipal = make(limits.principalPerMinute, (req) =>
    req.auth ? `principal:${req.auth.actor.realPrincipalId}` : `ip:${req.ip}`,
  );
  return {
    async auth(req, email) {
      await byIp(req);
      if (email) await byEmail(req);
    },
    principal: byPrincipal,
  };
}

function emailKey(req: FastifyRequest): string {
  const body = req.body as { email?: unknown } | undefined | null;
  return body && typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
}
