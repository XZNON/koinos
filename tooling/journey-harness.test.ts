import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { createFitVerifier, remoteKeyResolver } from '../apps/web/src/auth/fit.js';
import { TEST_APP_ID } from '../packages/testkit/src/forge/fit.js';
import { startFakeForge, type FakeForge } from '../packages/testkit/src/fake-forge.js';

const read = (rel: string): string => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
interface Svc {
  ports?: string[];
  networks?: string[];
  environment?: Record<string, string>;
}
const journey = parse(read('ops/compose.journey.yaml'), { logLevel: 'error' }) as {
  services: Record<string, Svc>;
};

let forge: FakeForge;
beforeAll(async () => {
  forge = await startFakeForge();
});
afterAll(async () => {
  await forge.close();
});

describe('journey harness (unit)', () => {
  it('a FIT minted by the fake Forge verifies with web verifyFit for the configured app ID', async () => {
    const res = await fetch(`${forge.url}/fit`, {
      method: 'POST',
      body: JSON.stringify({ installationId: 'inst-j', accountId: 'acct-asha', moduleKey: 'x' }),
    });
    const { token } = (await res.json()) as { token: string };
    const verify = createFitVerifier({
      appId: journey.services.web!.environment!.FORGE_APP_ID!,
      keys: remoteKeyResolver(`${forge.url}/.well-known/jwks.json`),
    });
    const claims = await verify(token);
    expect(claims?.principal).toBe('acct-asha');
    expect(claims?.app.installationId).toBe('inst-j');
    // The wrong app ID refuses it.
    const other = createFitVerifier({
      appId: '99999999-2222-4333-8444-555555555555',
      keys: remoteKeyResolver(`${forge.url}/.well-known/jwks.json`),
    });
    expect(await other(token)).toBeNull();
  });

  it('the overlay app ID is the testkit one, so a minted FIT is for this app', () => {
    expect(journey.services.web!.environment!.FORGE_APP_ID).toBe(TEST_APP_ID);
  });

  it('fakeforge joins only edge and publishes only on 127.0.0.1', () => {
    const f = journey.services.fakeforge!;
    expect(f.networks).toEqual(['edge']);
    for (const p of f.ports ?? []) expect(p).toMatch(/^127\.0\.0\.1:/);
  });

  it('the fake Jira is reachable through the fake Forge and holds what the control route sets', async () => {
    await fetch(`${forge.url}/control/issue`, {
      method: 'POST',
      body: JSON.stringify({
        key: 'CKO-1',
        summary: 'Fix checkout',
        status: 'To Do',
        statusCategory: 'new',
      }),
    });
    await fetch(`${forge.url}/control/myself`, {
      method: 'POST',
      body: JSON.stringify({ token: 'user-token-a', name: 'Asha' }),
    });
    const me = await fetch(`${forge.url}/rest/api/3/myself`, {
      headers: { authorization: 'Bearer user-token-a' },
    });
    expect(((await me.json()) as { displayName: string }).displayName).toBe('Asha');
    const issue = await fetch(`${forge.url}/rest/api/3/issue/CKO-1`, {
      headers: { authorization: 'Bearer user-token-a' },
    });
    expect(issue.status).toBe(200);
    const comments = await fetch(`${forge.url}/control/comments/CKO-1`);
    expect(await comments.json()).toEqual([]);
  });

  it('the production compose file references no fake and no journey service', () => {
    const base = read('ops/compose.yaml');
    expect(base).not.toMatch(/fake|journey/i);
  });
});
