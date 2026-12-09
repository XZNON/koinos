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

const call = (req: { forgeCall: ForgeCall | null }): ForgeCall => {
  if (!req.forgeCall) throw new HttpError('unauthenticated', 'Sign in to continue');
  return req.forgeCall;
};

/**
 * Forge lifecycle and scheduled routes (06 §Forge routes, 09 §2.2). Identity comes from the
 * verified FIT only; the body is never read. Each answers 204 with no Jira call.
 */
export function forgeRoutes(app: FastifyInstance, deps: ForgeRouteDeps): void {
  const { db, cache } = deps;

  app.post(FORGE_ROUTES.installed, { config: { auth: 'fit' } }, async (req, reply) => {
    const { claims } = call(req);
    await installInstallation(db, {
      installationId: claims.app.installationId,
      cloudId: claims.context?.cloudId,
      siteUrl: claims.context?.siteUrl,
      environmentId: claims.app.environment?.id,
    });
    return reply.code(204).send();
  });

  app.post(FORGE_ROUTES.uninstalled, { config: { auth: 'fit' } }, async (req, reply) => {
    const { claims } = call(req);
    await revokeInstallation(db, claims.app.installationId);
    cache.evictInstallation(claims.app.installationId);
    return reply.code(204).send();
  });

  app.post(FORGE_ROUTES.tick, { config: { auth: 'fit' } }, async (req, reply) => {
    const { claims, systemToken } = call(req);
    const installation = await getInstallation(db, claims.app.installationId);
    if (installation && !installation.revokedAt && systemToken) {
      cache.putSystem(installation.installationId, systemToken);
    }
    return reply.code(204).send();
  });
}
