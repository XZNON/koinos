import cookie from '@fastify/cookie';
import type { DbHandle } from '@koinos/db';
import Fastify, { type FastifyInstance } from 'fastify';
import { serializerCompiler, validatorCompiler } from 'fastify-type-provider-zod';
import { envelope, registerErrorHandling } from './errors.js';
import { cookieAuthenticator, registerAuth, type Authenticators } from './plugins/auth.js';
import { DEFAULT_RATE_LIMITS, createLimiters, type RateLimits } from './plugins/rate-limit.js';
import { registerHealth } from './routes/health.js';
import { API_ROUTES } from './routes/index.js';
import { registerStatic } from './static.js';

export interface ServerOptions {
  handle: DbHandle;
  /** Origin the browser uses (`KOINOS_PUBLIC_URL`); the CSRF `Origin` check compares against it. */
  publicOrigin: string;
  cookieSecure: boolean;
  logLevel?: string;
  rateLimits?: RateLimits;
  /** Extra authenticators; `cookie` is built in. FIT plugs in here from S3a. */
  fit?: Authenticators['fit'];
  /** Migrations bundled in the image; injectable for tests. */
  bundledMigrations?: () => number;
  /** Directory of the built SPA; undefined serves none. */
  staticDir?: string;
}

// pino redacts these headers wherever a request is logged (12 §6).
const REDACT = [
  'req.headers.authorization',
  'req.headers.cookie',
  'req.headers["x-forge-oauth-user"]',
  'req.headers["x-forge-oauth-system"]',
  'req.headers["x-koinos-csrf"]',
];

export async function buildServer(opts: ServerOptions): Promise<FastifyInstance> {
  const level = opts.logLevel ?? 'info';
  const app = Fastify({
    logger: level === 'silent' ? false : { level, redact: REDACT },
    // Requests are logged by the onResponse hook below: route pattern, never the raw URL.
    disableRequestLogging: true,
    genReqId: () => crypto.randomUUID(),
  });

  // An empty body with a JSON content type is "no body", not an error (sign-out, bodiless POSTs).
  app.addContentTypeParser('application/json', { parseAs: 'string' }, (_req, body, done) => {
    if (body === '') return done(null, undefined);
    try {
      done(null, JSON.parse(body as string));
    } catch {
      const err = new Error('Invalid JSON') as Error & { statusCode: number };
      err.statusCode = 400;
      done(err, undefined);
    }
  });

  // Routes declare the contracts' zod schemas; failures reach the 06 envelope in the error handler.
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  registerErrorHandling(app);
  await app.register(cookie);

  const { db } = opts.handle;
  const limiters = await createLimiters(app, opts.rateLimits ?? DEFAULT_RATE_LIMITS);
  registerAuth(app, {
    authenticators: { cookie: cookieAuthenticator(db), fit: opts.fit },
    publicOrigin: opts.publicOrigin,
    cookieSecure: opts.cookieSecure,
    limiters,
  });

  app.addHook('onResponse', (req, reply, done) => {
    req.log.info(
      {
        reqId: req.id,
        method: req.method,
        route: req.routeOptions.url ?? 'unmatched',
        status: reply.statusCode,
        ms: Math.round(reply.elapsedTime),
        workspace_id: req.auth?.actor.workspaceId,
        principal_id: req.auth?.actor.principalId,
      },
      'request',
    );
    done();
  });

  registerHealth(app, { pool: opts.handle.pool, bundled: opts.bundledMigrations });
  await app.register(
    (api, _opts, done) => {
      for (const register of API_ROUTES) {
        register(api, { db, cookieSecure: opts.cookieSecure });
      }
      // Unknown API paths are 404 envelopes, never the SPA.
      api.setNotFoundHandler((_req, reply) =>
        reply.code(404).send(envelope('not_found', 'Not found')),
      );
      done();
    },
    { prefix: '/api/v1' },
  );

  if (opts.staticDir) await registerStatic(app, opts.staticDir);
  return app;
}
