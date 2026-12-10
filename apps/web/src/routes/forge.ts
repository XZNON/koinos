import { FORGE_ROUTES } from '@koinos/contracts';
import { getInstallation, installInstallation, revokeInstallation } from '@koinos/core';
import type { Db } from '@koinos/db';
import type { FastifyInstance } from 'fastify';
import type { TokenCache } from '../forge/token-cache.js';
import { HttpError } from '../errors.js';
import type { ForgeCall } from '../plugins/auth.js';

export interface ForgeRouteDeps {
  db: Db;
  cache: TokenCache;
}

// Manifest module keys per route: the endpoint key and its trigger key.
const MODULE_KEYS: Record<string, readonly string[]> = {
  [FORGE_ROUTES.installed]: ['koinos-installed', 'installed'],
  [FORGE_ROUTES.uninstalled]: ['koinos-uninstalled', 'uninstalled'],
  [FORGE_ROUTES.tick]: ['koinos-tick', 'tick'],
};

/** The verified FIT. When it names its module, it must be this route's own (a lifecycle FIT cannot drive another route). */
const call = (req: { forgeCall: ForgeCall | null }, route: string): ForgeCall => {
  if (!req.forgeCall) throw new HttpError('unauthenticated', 'Sign in to continue');
  const key = req.forgeCall.claims.app.module?.key;
  if (key !== undefined && !MODULE_KEYS[route]?.includes(key)) {
    throw new HttpError('unauthenticated', 'Sign in to continue');
  }
  return req.forgeCall;
};

/**
 * Forge lifecycle and scheduled routes (06 §Forge routes, 09 §2.2). Identity comes from the
 * verified FIT only; the body is never read. Each answers 204 with no Jira call.
 */
export function forgeRoutes(app: FastifyInstance, deps: ForgeRouteDeps): void {
  const { db, cache } = deps;

  app.post(FORGE_ROUTES.installed, { config: { auth: 'fit' } }, async (req, reply) => {
    const { claims } = call(req, FORGE_ROUTES.installed);
    await installInstallation(db, {
      installationId: claims.app.installationId,
      cloudId: claims.context?.cloudId,
      siteUrl: claims.context?.siteUrl,
      environmentId: claims.app.environment?.id,
    });
    return reply.code(204).send();
  });

  app.post(FORGE_ROUTES.uninstalled, { config: { auth: 'fit' } }, async (req, reply) => {
    const { claims } = call(req, FORGE_ROUTES.uninstalled);
    await revokeInstallation(db, claims.app.installationId);
    cache.evictInstallation(claims.app.installationId);
    return reply.code(204).send();
  });

  app.post(FORGE_ROUTES.tick, { config: { auth: 'fit' } }, async (req, reply) => {
    const { claims, systemToken } = call(req, FORGE_ROUTES.tick);
    const installation = await getInstallation(db, claims.app.installationId);
    if (installation && !installation.revokedAt && systemToken) {
      cache.putSystem(installation.installationId, systemToken);
      cache.putApiBaseUrl(installation.installationId, claims.app.apiBaseUrl);
    }
    return reply.code(204).send();
  });
}
