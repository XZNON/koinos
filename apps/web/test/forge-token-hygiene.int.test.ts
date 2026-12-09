import { TEST_APP_ID, createFitSigner, startFakeJira } from '@koinos/testkit';
import { assertNoRowContains, tablesContaining } from '@koinos/testkit';
import { Writable } from 'node:stream';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FORGE_ROUTES } from '@koinos/contracts';
import { startForgeApp, type ForgeTestApp } from './forge-helpers.js';

let s: ForgeTestApp;
const lines: string[] = [];

beforeAll(async () => {
  // A real logger writing into memory, so redaction is exercised.
  s = await startForgeApp(
    { signer: await createFitSigner(), jira: await startFakeJira(), appId: TEST_APP_ID },
    {
      logLevel: 'info',
      logStream: new Writable({
        write(chunk: Buffer, _enc, cb) {
          lines.push(chunk.toString());
          cb();
        },
      }),
    },
  );
});
afterAll(async () => {
  await s.close();
});

describe('DN-11 token hygiene', () => {
  it('DN-11 after FIT requests carrying x-forge-oauth-* headers, neither the FIT nor either token appears in the log stream or any table row', async () => {
    const fit = await s.signer.sign({
      apiBaseUrl: s.jira.url,
      installationId: 'inst-hyg',
      accountId: 'hyg-acc',
    });
    s.jira.setMyself('USER-SECRET-TOKEN', 'Hyg Person');
    const get = await s.fit('GET', '/api/v1/auth/session', {
      token: fit,
      userToken: 'USER-SECRET-TOKEN',
      systemToken: 'SYSTEM-SECRET-TOKEN',
    });
    expect(get.status).toBe(200);
    const tick = await s.fit('POST', FORGE_ROUTES.tick, {
      fit: { installationId: 'inst-hyg', accountId: null },
      systemToken: 'SYSTEM-SECRET-TOKEN',
    });
    expect(tick.status).toBe(204);

    const log = lines.join('');
    expect(log).toContain('"route"'); // the logger ran
    for (const secret of [fit, 'USER-SECRET-TOKEN', 'SYSTEM-SECRET-TOKEN']) {
      expect(log).not.toContain(secret);
      await assertNoRowContains(s.t.db, secret);
    }
    expect(await tablesContaining(s.t.db, 'Hyg Person')).toContain('principal');
  });
});
