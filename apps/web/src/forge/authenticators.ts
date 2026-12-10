import type { FitClaims } from '@koinos/contracts';
import { resolveForgePrincipal, resolveInstallation } from '@koinos/core';
import type { Db } from '@koinos/db';
import type { FastifyRequest } from 'fastify';
import type { FitVerifier } from '../auth/fit.js';
import type { Authenticators, ForgeCall } from '../plugins/auth.js';
import type { TokenCache } from './token-cache.js';

/** The display name of a person from Jira, or null when it cannot be read. Called outside any transaction (INV-23). */
export type MyselfFetcher = (apiBaseUrl: string, userToken: string) => Promise<string | null>;

export interface ForgeAuthDeps {
  db: Db;
  verify: FitVerifier;
  cache: TokenCache;
  fetchMyself: MyselfFetcher;
}

const header = (req: FastifyRequest, name: string): string | undefined => {
  const v = req.headers[name];
  return typeof v === 'string' && v !== '' ? v : undefined;
};

async function verifyRequest(deps: ForgeAuthDeps, req: FastifyRequest): Promise<ForgeCall | null> {
  const match = /^Bearer (\S+)$/.exec(req.headers.authorization ?? '');
  if (!match?.[1]) return null;
  const claims: FitClaims | null = await deps.verify(match[1]);
  if (!claims) return null;
  const userToken = header(req, 'x-forge-oauth-user');
  const systemToken = header(req, 'x-forge-oauth-system');
  return {
    claims,
    ...(userToken ? { userToken } : {}),
    ...(systemToken ? { systemToken } : {}),
  };
}

/**
 * The FIT authenticators of 09 §2.2. `fit` serves `/api/v1` and needs a `principal` claim; `forge`
 * serves `/forge/*` and verifies only. Tokens go to the request context and the in-memory cache,
 * nowhere else (DN-11).
 */
export function forgeAuthenticators(
  deps: ForgeAuthDeps,
): Required<Pick<Authenticators, 'fit' | 'forge'>> {
  return {
    // /forge/* is for lifecycle and scheduled calls only: a FIT that names a person is a UI call.
    async forge(req) {
      const call = await verifyRequest(deps, req);
      return call && !call.claims.principal ? call : null;
    },
    async fit(req) {
      const call = await verifyRequest(deps, req);
      const accountId = call?.claims.principal;
      if (!call || !accountId) return null;
      const { claims } = call;
      const installation = await resolveInstallation(deps.db, {
        installationId: claims.app.installationId,
        cloudId: claims.context?.cloudId,
        siteUrl: claims.context?.siteUrl,
        environmentId: claims.app.environment?.id,
      });
      const actor = await resolveForgePrincipal(deps.db, {
        workspaceId: installation.workspaceId,
        accountId,
        fetchDisplayName: () =>
          call.userToken
            ? deps.fetchMyself(claims.app.apiBaseUrl, call.userToken)
            : Promise.resolve(null),
      });
      const base = {
        installationId: installation.installationId,
        apiBaseUrl: claims.app.apiBaseUrl,
      };
      deps.cache.putApiBaseUrl(base.installationId, base.apiBaseUrl);
      if (call.userToken) deps.cache.putUser(base.installationId, accountId, call.userToken);
      if (call.systemToken) deps.cache.putSystem(base.installationId, call.systemToken);
      return {
        actor,
        via: 'fit',
        forge: {
          installationId: installation.installationId,
          cloudId: installation.cloudId,
          siteUrl: installation.siteUrl,
          environmentId: installation.environmentId,
          ...(call.userToken
            ? {
                user: {
                  kind: 'forge_user' as const,
                  ...base,
                  accountId,
                  token: call.userToken,
                },
              }
            : {}),
          ...(call.systemToken
            ? { system: { kind: 'forge_system' as const, ...base, token: call.systemToken } }
            : {}),
        },
      };
    },
  };
}
