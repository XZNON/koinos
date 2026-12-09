import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  SignJWT,
  createLocalJWKSet,
  exportJWK,
  generateKeyPair,
  type JSONWebKeySet,
  type JWK,
  type JWTVerifyGetKey,
} from 'jose';

export const TEST_APP_ID = '11111111-2222-4333-8444-555555555555';

export interface FitOptions {
  installationId?: string;
  /** Atlassian accountId; `null` leaves the `principal` claim out (lifecycle and scheduled calls). */
  accountId?: string | null;
  cloudId?: string | null;
  siteUrl?: string | null;
  environmentId?: string;
  apiBaseUrl?: string;
  issuer?: string;
  audience?: string;
  /** Seconds relative to now. */
  expiresInSeconds?: number;
  notBeforeInSeconds?: number;
  /** Sign with a different key set than the one the signer publishes. */
  signWith?: TestKeyPair;
  alg?: string;
  /** The invoked module key, as claim app.module.key. */
  moduleKey?: string;
}

export interface TestKeyPair {
  kid: string;
  privateKey: Awaited<ReturnType<typeof generateKeyPair>>['privateKey'];
  publicJwk: JWK;
}

let seq = 0;

export async function createTestKeyPair(): Promise<TestKeyPair> {
  const { publicKey, privateKey } = await generateKeyPair('RS256', { extractable: true });
  seq += 1;
  const kid = `test-key-${seq}`;
  return { kid, privateKey, publicJwk: { ...(await exportJWK(publicKey)), kid, alg: 'RS256' } };
}

export interface FitSigner {
  keys: TestKeyPair[];
  /** The published JWKS document. */
  jwks(): JSONWebKeySet;
  /** A resolver over the current keys, for unit tests that skip HTTP. */
  resolver(): JWTVerifyGetKey;
  /** Adds a key (rotation); later `sign` calls use the newest key. */
  rotate(): Promise<TestKeyPair>;
  sign(options?: FitOptions): Promise<string>;
}

/** A test key pair and a Forge Invocation Token signer. Never uses real Forge credentials. */
export async function createFitSigner(): Promise<FitSigner> {
  const keys = [await createTestKeyPair()];
  const signer: FitSigner = {
    keys,
    jwks: () => ({ keys: keys.map((k) => k.publicJwk) }),
    resolver: () => createLocalJWKSet(signer.jwks()),
    async rotate() {
      const k = await createTestKeyPair();
      keys.push(k);
      return k;
    },
    async sign(o = {}) {
      const key = o.signWith ?? keys[keys.length - 1]!;
      const claims: Record<string, unknown> = {
        app: {
          installationId: o.installationId ?? 'installation-a',
          apiBaseUrl: o.apiBaseUrl ?? 'http://127.0.0.1:1/ex/jira/cloud-a',
          environment: { id: o.environmentId ?? 'env-1' },
          ...(o.moduleKey ? { module: { key: o.moduleKey } } : {}),
        },
        context: {
          ...(o.cloudId === null ? {} : { cloudId: o.cloudId ?? 'cloud-a' }),
          ...(o.siteUrl === null ? {} : { siteUrl: o.siteUrl ?? 'https://site-a.atlassian.net' }),
        },
        ...(o.accountId === null ? {} : { principal: o.accountId ?? 'account-1' }),
      };
      const now = Math.floor(Date.now() / 1000);
      return new SignJWT(claims)
        .setProtectedHeader({ alg: o.alg ?? 'RS256', kid: key.kid })
        .setIssuer(o.issuer ?? 'forge/invocation-token')
        .setAudience(o.audience ?? TEST_APP_ID)
        .setIssuedAt(now)
        .setNotBefore(now + (o.notBeforeInSeconds ?? 0))
        .setExpirationTime(now + (o.expiresInSeconds ?? 120))
        .sign(key.privateKey);
    },
  };
  return signer;
}

export interface JwksServer {
  url: string;
  requests(): number;
  close(): Promise<void>;
}

/** Serves the signer's current JWKS over HTTP; rotation shows up on the next request. */
export async function startJwksServer(signer: FitSigner): Promise<JwksServer> {
  let count = 0;
  const server: Server = createServer((_req, res) => {
    count += 1;
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify(signer.jwks()));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}/.well-known/jwks.json`,
    requests: () => count,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}
