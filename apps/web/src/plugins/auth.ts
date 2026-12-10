import { Uuid, type ConnectorAuth, type FitClaims } from '@koinos/contracts';
import { assertPersonaTarget, isKoinosError, resetPersonaSession, type Actor } from '@koinos/core';
import type { Db } from '@koinos/db';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { SESSION_COOKIE, SESSION_TTL_MS, cookieOptions, resolveSession } from '../auth/sessions.js';
import { HttpError } from '../errors.js';
import type { Limiters } from './rate-limit.js';

/** Per-route auth mode (06 §Conventions, Auth column). */
export type AuthMode = 'cookie' | 'fit' | 'either' | 'public';

/** What a verified FIT gives a request (09 §2.2 steps 2 and 4). Request context only; never stored or logged. */
export interface ForgeContext {
  installationId: string;
  cloudId: string;
  siteUrl: string;
  environmentId: string;
  /** Credentials for connector calls; absent when the invocation carried none. */
  user?: Extract<ConnectorAuth, { kind: 'forge_user' }>;
  system?: Extract<ConnectorAuth, { kind: 'forge_system' }>;
}

export interface AuthResult {
  actor: Actor;
  via: 'cookie' | 'fit';
  /** Set for cookie sessions. */
  session?: { tokenHash: Buffer; userAccountId: string; slid: boolean };
  /** Set for FIT requests. */
  forge?: ForgeContext;
}

/** A verified FIT on a `/forge/*` route: lifecycle and scheduled calls carry no person. */
export interface ForgeCall {
  claims: FitClaims;
  userToken?: string;
  systemToken?: string;
}

/** Returns the verified identity of a request, or null when it carries none of this kind. */
export type Authenticator = (req: FastifyRequest) => Promise<AuthResult | null>;

export interface Authenticators {
  cookie: Authenticator;
  /** FIT on `/api/v1`: a person's invocation. Absent when Forge is off (`FORGE_APP_ID` unset). */
  fit?: Authenticator;
  /** FIT on `/forge/*`: verification only, no principal. */
  forge?: (req: FastifyRequest) => Promise<ForgeCall | null>;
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
    /** Verified FIT of a `/forge/*` route. */
    forgeCall: ForgeCall | null;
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
  limiters: Limiters;
  db: Db;
  /** `KOINOS_DEMO_MODE_ALLOWED` (INV-29). */
  demoModeAllowed: boolean;
}

function emailOf(req: FastifyRequest): string | null {
  const body = req.body as { email?: unknown } | undefined | null;
  return body && typeof body.email === 'string' ? body.email.trim().toLowerCase() : null;
}

/**
 * Step 3, persona (06 Persona, INV-29): every request that acts as a persona is re-checked against
 * the flags, the real person's admin right and the target. Cookie: the persona comes from the
 * session only and `X-Koinos-Act-As` is ignored; a failed re-check resets the session to the real
 * person and answers 404. FIT: the header names the persona; `realPrincipalId` stays the person.
 */
async function applyPersona(
  opts: AuthPluginOptions,
  result: AuthResult,
  header: string | string[] | undefined,
): Promise<AuthResult> {
  const { actor } = result;
  if (result.via === 'cookie') {
    if (actor.principalId === actor.realPrincipalId || !result.session) return result;
    try {
      await assertPersonaTarget(opts.db, {
        workspaceId: actor.workspaceId,
        realPrincipalId: actor.realPrincipalId,
        targetPrincipalId: actor.principalId,
        envAllowed: opts.demoModeAllowed,
      });
    } catch (err) {
      if (!isKoinosError(err) || err.code !== 'not_found') throw err;
      await resetPersonaSession(opts.db, {
        tokenHash: result.session.tokenHash,
        workspaceId: actor.workspaceId,
        realPrincipalId: actor.realPrincipalId,
        personaId: actor.principalId,
      });
      throw new HttpError('not_found', 'Not found');
    }
    return result;
  }
  if (header === undefined) return result;
  const parsed = typeof header === 'string' ? Uuid.safeParse(header) : null;
  if (!parsed?.success) throw new HttpError('not_found', 'Not found');
  try {
    const target = await assertPersonaTarget(opts.db, {
      workspaceId: actor.workspaceId,
      realPrincipalId: actor.realPrincipalId,
      targetPrincipalId: parsed.data,
      envAllowed: opts.demoModeAllowed,
    });
    return {
      ...result,
      actor: {
        ...actor,
        principalId: target.principalId,
        kind: target.kind,
        isAdmin: target.isAdmin,
      },
    };
  } catch (err) {
    if (isKoinosError(err) && err.code === 'not_found')
      throw new HttpError('not_found', 'Not found');
    throw err;
  }
}

/**
 * Runs the 06 pipeline steps 1 to 4 in order for every route: authenticate (401), CSRF (403),
 * resolve actor, rate limit (429). Validation, authorization and receipts belong to the routes.
 */
export function registerAuth(app: FastifyInstance, opts: AuthPluginOptions): void {
  app.decorateRequest('auth', null);
  app.decorateRequest('forgeCall', null);

  // Steps 1 and 2 run before the body is read.
  app.addHook('onRequest', async (req, reply) => {
    const mode = req.routeOptions.config.auth;
    if (!mode) return; // unknown routes fall to the not-found handler
    let result: AuthResult | null = null;
    if (mode !== 'public') {
      const bearer = req.headers.authorization !== undefined;
      if (req.routeOptions.url?.startsWith('/forge/')) {
        // Lifecycle and scheduled calls: FIT only, no principal (09 §2.2).
        if (!opts.authenticators.forge) throw new HttpError('not_found', 'Not found');
        req.forgeCall = await opts.authenticators.forge(req);
        if (!req.forgeCall) throw new HttpError('unauthenticated', 'Sign in to continue');
        return;
      }
      if (bearer) {
        // A Bearer token always means FIT: no fallback to the cookie (INV-01).
        if (!opts.authenticators.fit) throw new HttpError('not_found', 'Not found');
        if (mode === 'fit' || mode === 'either') result = await opts.authenticators.fit(req);
      } else {
        if (mode === 'cookie' || mode === 'either') result = await opts.authenticators.cookie(req);
      }
      if (!result) throw new HttpError('unauthenticated', 'Sign in to continue');
      result = await applyPersona(opts, result, req.headers['x-koinos-act-as']);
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

  // Step 4 runs in preValidation: after auth and CSRF (onRequest), before validation (step 5), with the body parsed for the per-email key.
  app.addHook('preValidation', async (req) => {
    const config = req.routeOptions.config;
    if (!config.auth) return;
    if (config.limit === 'auth') await opts.limiters.auth(req, emailOf(req));
    else await opts.limiters.principal(req);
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
