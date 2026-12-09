import type { Actor } from '@koinos/core';
import type { Db } from '@koinos/db';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { SESSION_COOKIE, SESSION_TTL_MS, cookieOptions, resolveSession } from '../auth/sessions.js';
import { HttpError } from '../errors.js';
import type { RateLimiter } from './rate-limit.js';

/** Per-route auth mode (06 §Conventions, Auth column). */
export type AuthMode = 'cookie' | 'fit' | 'either' | 'public';

export interface AuthResult {
  actor: Actor;
  via: 'cookie' | 'fit';
  /** Set for cookie sessions. */
  session?: { tokenHash: Buffer; userAccountId: string; slid: boolean };
}

/** Returns the verified identity of a request, or null when it carries none of this kind. */
export type Authenticator = (req: FastifyRequest) => Promise<AuthResult | null>;

export interface Authenticators {
  cookie: Authenticator;
  /** Forge Invocation Token authenticator; plugged in from S3a. Until then `fit` never matches. */
  fit?: Authenticator;
}

export interface RouteConfig {
  auth: AuthMode;
  /** `auth` applies the 10/min per IP and per email limit instead of the per-principal one. */
  limit?: 'auth';
}

declare module 'fastify' {
  interface FastifyContextConfig {
    auth?: AuthMode;
    limit?: 'auth';
  }
  interface FastifyRequest {
    /** Verified identity; null on public routes and before authentication. */
    auth: AuthResult | null;
  }
}

const MUTATING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export function cookieAuthenticator(db: Db): Authenticator {
  return async (req) => {
    const token = req.cookies[SESSION_COOKIE];
    if (!token) return null;
    const session = await resolveSession(db, token);
    if (!session) return null;
    return {
      actor: session.actor,
      via: 'cookie',
      session: {
        tokenHash: session.tokenHash,
        userAccountId: session.userAccountId,
        slid: session.slid,
      },
    };
  };
}

export interface AuthPluginOptions {
  authenticators: Authenticators;
  publicOrigin: string;
  cookieSecure: boolean;
  limiter: RateLimiter;
}

function emailOf(req: FastifyRequest): string | null {
  const body = req.body as { email?: unknown } | undefined | null;
  return body && typeof body.email === 'string' ? body.email.trim().toLowerCase() : null;
}

/**
 * Runs the 06 pipeline steps 1 to 4 in order for every route: authenticate (401), CSRF (403),
 * resolve actor, rate limit (429). Validation, authorization and receipts belong to the routes.
 */
export function registerAuth(app: FastifyInstance, opts: AuthPluginOptions): void {
  app.decorateRequest('auth', null);

  // Steps 1 and 2 run before the body is read.
  app.addHook('onRequest', async (req, reply) => {
    const mode = req.routeOptions.config.auth;
    if (!mode) return; // unknown routes fall to the not-found handler
    let result: AuthResult | null = null;
    if (mode !== 'public') {
      if (mode === 'cookie' || mode === 'either') result = await opts.authenticators.cookie(req);
      if (!result && (mode === 'fit' || mode === 'either') && opts.authenticators.fit) {
        result = await opts.authenticators.fit(req);
      }
      if (!result) throw new HttpError('unauthenticated', 'Sign in to continue');
    }
    req.auth = result;
    // The server-side expiry slid, so slide the browser's copy too (DN-7); same flags as sign-in.
    const token = req.cookies[SESSION_COOKIE];
    if (result?.session?.slid && token) {
      void reply.setCookie(SESSION_COOKIE, token, {
        ...cookieOptions(opts.cookieSecure),
        maxAge: Math.floor(SESSION_TTL_MS / 1000),
      });
    }
    if (MUTATING.has(req.method) && result?.via !== 'fit') {
      const origin = req.headers.origin;
      if (req.headers['x-koinos-csrf'] !== '1' || origin !== opts.publicOrigin) {
        throw new HttpError('csrf_failed', 'The request was not accepted');
      }
    }
  });

  // Step 4 needs the parsed body for the per-email key.
  app.addHook('preHandler', (req, _reply, done) => {
    try {
      const config = req.routeOptions.config;
      if (config.auth) {
        if (config.limit === 'auth') {
          opts.limiter.consume(`ip:${req.ip}`, opts.limiter.authPerMinute);
          const email = emailOf(req);
          if (email) opts.limiter.consume(`email:${email}`, opts.limiter.authPerMinute);
        } else {
          const key = req.auth ? `principal:${req.auth.actor.realPrincipalId}` : `ip:${req.ip}`;
          opts.limiter.consume(key, opts.limiter.principalPerMinute);
        }
      }
      done();
    } catch (err) {
      done(err as Error);
    }
  });
}

/** The verified actor of a request on a route that is not public. */
export function requireAuth(req: FastifyRequest): AuthResult {
  if (!req.auth) throw new HttpError('unauthenticated', 'Sign in to continue');
  return req.auth;
}

/** The cookie session of a request on a `cookie` route. */
export function requireSession(req: FastifyRequest): {
  actor: Actor;
  tokenHash: Buffer;
  userAccountId: string;
} {
  const auth = requireAuth(req);
  if (!auth.session) throw new HttpError('unauthenticated', 'Sign in to continue');
  return { actor: auth.actor, ...auth.session };
}
