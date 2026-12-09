import {
  TEST_APP_ID,
  createFitSigner,
  createTestKeyPair,
  startJwksServer,
  type FitSigner,
  type JwksServer,
} from '@koinos/testkit';
import { SignJWT } from 'jose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { audiencesFor, createFitVerifier, remoteKeyResolver } from './fit.js';

let signer: FitSigner;
let verify: ReturnType<typeof createFitVerifier>;

beforeAll(async () => {
  signer = await createFitSigner();
  verify = createFitVerifier({ appId: TEST_APP_ID, keys: signer.resolver() });
});

describe('FIT verification', () => {
  it('a valid token yields its claims', async () => {
    const claims = await verify(await signer.sign({ installationId: 'i-1', accountId: 'acc' }));
    expect(claims?.app.installationId).toBe('i-1');
    expect(claims?.principal).toBe('acc');
  });

  it('the app ARI form of the ID is accepted as audience too', async () => {
    const claims = await verify(
      await signer.sign({ audience: audiencesFor(TEST_APP_ID)[1] as string }),
    );
    expect(claims).not.toBeNull();
  });

  it('INV-01 expired FIT → rejected', async () => {
    expect(await verify(await signer.sign({ expiresInSeconds: -60 }))).toBeNull();
  });

  it('INV-01 nbf in the future beyond 10 s → rejected; within 10 s → accepted', async () => {
    expect(await verify(await signer.sign({ notBeforeInSeconds: 60 }))).toBeNull();
    expect(await verify(await signer.sign({ notBeforeInSeconds: 5 }))).not.toBeNull();
  });

  it('INV-01 wrong aud → rejected', async () => {
    expect(await verify(await signer.sign({ audience: 'another-app' }))).toBeNull();
  });

  it('INV-01 wrong iss → rejected', async () => {
    expect(await verify(await signer.sign({ issuer: 'someone-else' }))).toBeNull();
  });

  it('INV-01 unknown kid and a bad signature → rejected', async () => {
    const stranger = await createTestKeyPair();
    expect(await verify(await signer.sign({ signWith: stranger }))).toBeNull();
    // Same kid as a published key, different private key.
    const forged = await createTestKeyPair();
    const spoof = { ...forged, kid: signer.keys[0]!.kid };
    expect(await verify(await signer.sign({ signWith: spoof }))).toBeNull();
  });

  it('INV-01 alg none and HS256 signed with the public key → rejected', async () => {
    const b64 = (o: unknown): string => Buffer.from(JSON.stringify(o)).toString('base64url');
    const now = Math.floor(Date.now() / 1000);
    const payload = {
      iss: 'forge/invocation-token',
      aud: TEST_APP_ID,
      exp: now + 60,
      app: { installationId: 'i', apiBaseUrl: 'http://x.test' },
    };
    const none = `${b64({ alg: 'none', typ: 'JWT' })}.${b64(payload)}.`;
    expect(await verify(none)).toBeNull();
    const secret = new TextEncoder().encode(JSON.stringify(signer.keys[0]!.publicJwk));
    const hs = await new SignJWT(payload)
      .setProtectedHeader({ alg: 'HS256', kid: signer.keys[0]!.kid })
      .sign(secret);
    expect(await verify(hs)).toBeNull();
  });

  it('missing app.installationId → rejected', async () => {
    const key = signer.keys[0]!;
    const token = await new SignJWT({ app: { apiBaseUrl: 'http://x.test' } })
      .setProtectedHeader({ alg: 'RS256', kid: key.kid })
      .setIssuer('forge/invocation-token')
      .setAudience(TEST_APP_ID)
      .setExpirationTime('2m')
      .sign(key.privateKey);
    expect(await verify(token)).toBeNull();
  });

  it('garbage is rejected without throwing', async () => {
    expect(await verify('not-a-jwt')).toBeNull();
  });
});

describe('JWKS rotation', () => {
  let server: JwksServer;
  beforeAll(async () => {
    server = await startJwksServer(signer);
  });
  afterAll(async () => {
    await server.close();
  });

  it('an unknown kid triggers one refetch, then verifies', async () => {
    const remote = createFitVerifier({
      appId: TEST_APP_ID,
      keys: remoteKeyResolver(server.url, 0),
    });
    expect(await remote(await signer.sign())).not.toBeNull();
    const before = server.requests();
    await signer.rotate();
    expect(await remote(await signer.sign())).not.toBeNull();
    expect(server.requests()).toBe(before + 1);
  });
});
