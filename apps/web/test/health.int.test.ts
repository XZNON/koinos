import { createDb } from '@koinos/db';
import { bundledCount } from '@koinos/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { api, startApp, type TestApp, errorCode } from './helpers.js';

let s: TestApp;

beforeAll(async () => {
  s = await startApp();
});
afterAll(async () => {
  await s.close();
});

describe('health', () => {
  it('/healthz gives 200 with no database', async () => {
    // A pool pointing nowhere: the route must not touch it.
    const dead = createDb('postgres://nobody:none@127.0.0.1:1/none');
    const app = await startApp({}, { ...dead, name: 'none', url: '' });
    const res = await api(app.app, 'GET', '/healthz');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true });
    await app.app.close();
    await dead.destroy();
  });

  it('/readyz gives 200 when applied equals bundled', async () => {
    const res = await api(s.app, 'GET', '/readyz');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true });
  });

  it('/readyz gives 503 when applied differs from bundled', async () => {
    const behind = await startApp({ bundledMigrations: () => bundledCount() + 1 }, s.t);
    const res = await api(behind.app, 'GET', '/readyz');
    expect(res.status).toBe(503);
    await behind.close();
  });

  it('/readyz gives 503 when the database is unreachable', async () => {
    const dead = createDb('postgres://nobody:none@127.0.0.1:1/none');
    const app = await startApp({}, { ...dead, name: 'none', url: '' });
    expect((await api(app.app, 'GET', '/readyz')).status).toBe(503);
    await app.app.close();
    await dead.destroy();
  });

  it('an unknown API path gives a not_found envelope', async () => {
    const res = await api(s.app, 'GET', '/nope');
    expect(res.status).toBe(404);
    expect(errorCode(res)).toBe('not_found');
  });
});
