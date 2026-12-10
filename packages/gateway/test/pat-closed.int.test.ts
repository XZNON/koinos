import { startFakeProvider, personWithPat, type FakeProvider } from '@koinos/testkit';
import {
  createTestDb,
  fakeModels,
  startWebApp,
  type TestDb,
  type WebApp,
} from '@koinos/testkit/web-app';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

let t: TestDb;
let web: WebApp;
let provider: FakeProvider;
beforeAll(async () => {
  t = await createTestDb();
  provider = await startFakeProvider({ answers: ['never'] });
  web = await startWebApp(t, { models: fakeModels(provider), serviceToken: 'svc-test-token' });
});
afterAll(async () => {
  await web.close();
  await provider.close();
  await t.destroy();
});

describe('INV-01 PAT: the gateway is closed to kp_ bearers', () => {
  it('a valid PAT on chat/completions and systemone gets 401, no provider call, no spend row', async () => {
    const p = await personWithPat(t.db);
    const before = provider.requests.length;
    for (const path of ['/gateway/v1/chat/completions', '/gateway/v1/systemone']) {
      const res = await fetch(`${web.url}${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${p.token}` },
        body: JSON.stringify({ model: 'turns.default', stream: true, messages: [] }),
      });
      expect(res.status).toBe(401);
      expect(await res.text()).not.toContain(p.token);
    }
    expect(provider.requests).toHaveLength(before);
    const spend = await t.db.selectFrom('spend_day').select('scope').execute();
    expect(spend).toHaveLength(0);
  });
});
