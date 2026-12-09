import { FitClaims } from '@koinos/contracts';
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose';

export const FIT_ISSUER = 'forge/invocation-token';
const APP_ARI_PREFIX = 'ari:cloud:ecosystem::app/';

/** Source of verification keys. Tests inject a local one; production uses the remote JWKS. */
export type FitKeyResolver = JWTVerifyGetKey;

/** `createRemoteJWKSet` caches keys and refetches on an unknown `kid`, at most once per cooldown. */
export function remoteKeyResolver(jwksUrl: string, cooldownMs?: number): FitKeyResolver {
  return createRemoteJWKSet(new URL(jwksUrl), {
    ...(cooldownMs !== undefined ? { cooldownDuration: cooldownMs } : {}),
  });
}

/** The audience is the app ID; accept both the bare uuid and its ARI form. */
export function audiencesFor(appId: string): string[] {
  const bare = appId.startsWith(APP_ARI_PREFIX) ? appId.slice(APP_ARI_PREFIX.length) : appId;
  return [bare, `${APP_ARI_PREFIX}${bare}`];
}

export type FitVerifier = (token: string) => Promise<FitClaims | null>;

/**
 * Verifies a Forge Invocation Token (09 §2.2 step 1): RS256 only, issuer `forge/invocation-token`,
 * audience = the app ID, `exp`/`nbf` with 10 s skew. Any failure is null; the reason is never
 * reported, and the token is never logged.
 */
export function createFitVerifier(opts: {
  appId: string;
  keys: FitKeyResolver;
  /** Epoch-seconds clock; tests move it. */
  now?: () => Date;
}): FitVerifier {
  const audience = audiencesFor(opts.appId);
  return async (token) => {
    try {
      const { payload } = await jwtVerify(token, opts.keys, {
        issuer: FIT_ISSUER,
        audience,
        algorithms: ['RS256'],
        clockTolerance: 10,
        ...(opts.now ? { currentDate: opts.now() } : {}),
      });
      const claims = FitClaims.safeParse(payload);
      return claims.success ? claims.data : null;
    } catch {
      return null;
    }
  };
}
