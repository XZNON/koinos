import { FORGE_ROUTES } from '@koinos/contracts';
import { TEST_APP_ID, createFitSigner, startFakeJira } from '@koinos/testkit';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startForgeApp, type ForgeTestApp } from './forge-helpers.js';
import { errorCode } from './helpers.js';

let s: ForgeTestApp;

beforeAll(async () => {
  s = await startForgeApp({
    signer: await createFitSigner(),
    jira: await startFakeJira(),
    appId: TEST_APP_ID,
  });
});
afterAll(async () => {
  await s.close();
});

const life = {
  installationId: 'inst-guard',
  siteUrl: 'https://guard.atlassian.net',
  cloudId: 'cloud-guard',
};
const revokedAt = async (): Promise<Date | null | undefined> =>
  (
    await s.t.db
      .selectFrom('forge_installation')
      .select('revoked_at')
      .where('installation_id', '=', 'inst-guard')
      .executeTakeFirst()
  )?.revoked_at;

describe('INV-01 /forge/v1/* is for lifecycle FITs only', () => {
  it('a UI FIT (with principal) on any /forge route → 401 and revoked_at stays null', async () => {
    await s.fit('POST', FORGE_ROUTES.installed, { fit: { ...life, accountId: null } });
    for (const route of Object.values(FORGE_ROUTES)) {
      const res = await s.fit('POST', route, { fit: { ...life, accountId: 'person' } });
      expect(res.status).toBe(401);
      expect(errorCode(res)).toBe('unauthenticated');
    }
    expect(await revokedAt()).toBeNull();
  });

  it('a lifecycle FIT with the wrong module key on uninstalled → 401; the right one works', async () => {
    const fit = { ...life, accountId: null };
    const wrong = await s.fit('POST', FORGE_ROUTES.uninstalled, {
      fit: { ...fit, moduleKey: 'koinos-tick' },
    });
    expect(wrong.status).toBe(401);
    expect(await revokedAt()).toBeNull();
    const right = await s.fit('POST', FORGE_ROUTES.uninstalled, {
      fit: { ...fit, moduleKey: 'koinos-uninstalled' },
    });
    expect(right.status).toBe(204);
    expect(await revokedAt()).not.toBeNull();
  });
});
