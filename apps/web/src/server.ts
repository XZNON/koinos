import cookie from '@fastify/cookie';
import type { DbHandle } from '@koinos/db';
import Fastify, { type FastifyInstance } from 'fastify';
import { serializerCompiler, validatorCompiler } from 'fastify-type-provider-zod';
import { envelope, registerErrorHandling } from './errors.js';
import {
  EMPTY_CONNECTOR_REGISTRY,
  FaultStore,
  registerFaultEventHook,
  settleLateFaults,
  type ConnectorRegistry,
} from '@koinos/core';
import { fetchMyself } from '@koinos/connectors';
import type { GatewayPauseOptions, ModelsConfig } from '@koinos/gateway';
import { createFitVerifier, type FitKeyResolver } from './auth/fit.js';
import { forgeAuthenticators, type MyselfFetcher } from './forge/authenticators.js';
import { createTokenCache, type TokenCache } from './forge/token-cache.js';
import { cookieAuthenticator, registerAuth } from './plugins/auth.js';
import { forgeRoutes } from './routes/forge.js';
import { DEFAULT_RATE_LIMITS, createLimiters, type RateLimits } from './plugins/rate-limit.js';
import { PresenceStore } from './presence/store.js';
import { gatewayRoutes } from './routes/gateway.js';
import { mcpRoutes } from './routes/mcp.js';
import { registerHealth } from './routes/health.js';
import { API_ROUTES } from './routes/index.js';
import { registerStatic } from './static.js';

export interface ServerOptions {
  /** `KOINOS_SERVICE_TOKEN`; without it `/gateway/v1/systemone` refuses every call. */
  serviceToken?: string;
  handle: DbHandle;
  /** Origin the browser uses (`KOINOS_PUBLIC_URL`); the CSRF `Origin` check compares against it. */
  publicOrigin: string;
  cookieSecure: boolean;
  logLevel?: string;
  /** Where log lines go; tests capture them. Defaults to stdout. */
  logStream?: NodeJS.WritableStream;
  rateLimits?: RateLimits;
  /** Proxies whose X-Forwarded-For entries count (`KOINOS_TRUST_PROXY_HOPS`); default 0 ignores the header. */
  trustProxyHops?: number;
  /** Forge entry (09 §2.2); undefined turns it off: Bearer requests and /forge/* answer 404. */
  forge?: {
    appId: string;
    keys: FitKeyResolver;
    fetchMyself?: MyselfFetcher;
    cache?: TokenCache;
  };
  /** Model routes (`KOINOS_MODELS_CONFIG`); undefined leaves `/gateway` unmounted. */
  models?: ModelsConfig;
  /** Routes a person may choose for an agent role (D24); defaults to the `selectable` routes of `models`. */
  selectableRoutes?: readonly string[];
  /** Daily ceilings (micro-USD) and the kill switch; defaults are DN-12 (5 / 25 USD) and off. */
  spend?: { workspaceCeilingMicrousd: number; globalCeilingMicrousd: number; killSwitch: boolean };
  /** Pause and backoff of the gateway (08 §5); tests inject a fast sleep. */
  gateway?: GatewayPauseOptions;
  /** Provider HTTP client for the gateway; tests inject one. */
  gatewayFetch?: typeof fetch;
  /** Migrations bundled in the image; injectable for tests. */
  bundledMigrations?: () => number;
  /** Directory of the built SPA; undefined serves none. */
  staticDir?: string;
  /** Presence store; a new one per server unless injected (tests inject a fake clock). */
  presence?: PresenceStore;
  /** Connectors by id, built at boot; the default is empty (C-4, D21). */
  connectors?: ConnectorRegistry;
  /** `KOINOS_DEMO_MODE_ALLOWED` (INV-29); default false: every demo route is 404. */
  demoModeAllowed?: boolean;
  /** Armed demo faults; share the store with the Jira connector's `replyFilter` (DN-15). */
  faults?: FaultStore;
}

// pino redacts these headers wherever a request is logged (12 §6).
const REDACT = [
  'req.headers.authorization',
  'req.headers.cookie',
  'req.headers["x-forge-oauth-user"]',
  'req.headers["x-forge-oauth-system"]',
  'req.headers["x-koinos-csrf"]',
];

/** `false` for 0 hops; else trusts the first `hops` addresses of the chain (socket first). */
function hopsTrust(hops: number): false | ((address: string, i: number) => boolean) {
  return hops > 0 ? (_address, i) => i < hops : false;
}

export async function buildServer(opts: ServerOptions): Promise<FastifyInstance> {
  const level = opts.logLevel ?? 'info';
  const app = Fastify({
    logger:
      level === 'silent'
        ? false
        : { level, redact: REDACT, ...(opts.logStream ? { stream: opts.logStream } : {}) },
    // Requests are logged by the onResponse hook below: route pattern, never the raw URL.
    disableRequestLogging: true,
    // Fastify fails closed on a bare number, so count hops here: the socket and the next N-1 entries.
    trustProxy: hopsTrust(opts.trustProxyHops ?? 0),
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
  const presence = opts.presence ?? new PresenceStore();
  const demoModeAllowed = opts.demoModeAllowed ?? false;
  const faults = opts.faults ?? new FaultStore();
  const limiters = await createLimiters(app, opts.rateLimits ?? DEFAULT_RATE_LIMITS);
  const cache = opts.forge?.cache ?? createTokenCache();
  const forge = opts.forge
    ? forgeAuthenticators({
        db,
        cache,
        verify: createFitVerifier({ appId: opts.forge.appId, keys: opts.forge.keys }),
        fetchMyself:
          opts.forge.fetchMyself ??
          (async (apiBaseUrl, token) => {
            const r = await fetchMyself(apiBaseUrl, token);
            return r.ok ? r.displayName : null;
          }),
      })
    : undefined;
  registerAuth(app, {
    authenticators: { cookie: cookieAuthenticator(db), ...forge },
    publicOrigin: opts.publicOrigin,
    cookieSecure: opts.cookieSecure,
    limiters,
    db,
    demoModeAllowed,
  });
  // The audit names the admin who armed a dropped reply (S13 ruling 8).
  const unregisterFaultHook = registerFaultEventHook(faults);
  app.addHook('onClose', (_app, done) => {
    unregisterFaultHook();
    done();
  });
  // A drop whose action left `dispatching` first (timeout, sweep) never reached that hook: account
  // for it before the response that learned of it is sent, so the audit stays truthful.
  app.addHook('onSend', async (_req, _reply, payload) => {
    if (faults.droppedActionIds().length > 0) await settleLateFaults(db, faults);
    return payload;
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

  if (forge) forgeRoutes(app, { db, cache });
  registerHealth(app, { pool: opts.handle.pool, bundled: opts.bundledMigrations });
  mcpRoutes(app, { db, ...(opts.connectors ? { connectors: opts.connectors } : {}) });
  if (opts.models) {
    gatewayRoutes(app, {
      db,
      models: opts.models,
      ceilings: {
        workspaceMicrousd: opts.spend?.workspaceCeilingMicrousd ?? 5_000_000,
        globalMicrousd: opts.spend?.globalCeilingMicrousd ?? 25_000_000,
      },
      killSwitch: opts.spend?.killSwitch ?? false,
      ...(opts.serviceToken ? { serviceToken: opts.serviceToken } : {}),
      ...(opts.gatewayFetch ? { fetchImpl: opts.gatewayFetch } : {}),
      ...(opts.gateway ? { pause: opts.gateway } : {}),
    });
  }
  const selectableRoutes =
    opts.selectableRoutes ??
    Object.entries(opts.models?.file.routes ?? {})
      .filter(([, r]) => r.selectable)
      .map(([name]) => name);
  await app.register(
    (api, _opts, done) => {
      for (const register of API_ROUTES) {
        register(api, {
          db,
          cookieSecure: opts.cookieSecure,
          presence,
          publicOrigin: opts.publicOrigin,
          connectors: opts.connectors ?? EMPTY_CONNECTOR_REGISTRY,
          tokenCache: cache,
          killSwitch: opts.spend?.killSwitch ?? false,
          demoAllowed: demoModeAllowed,
          faults,
          selectableRoutes,
        });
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
