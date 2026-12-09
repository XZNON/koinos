import { FORGE_ROUTES } from '@koinos/contracts';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import { beforeAll, describe, expect, it } from 'vitest';

const script = fileURLToPath(new URL('../scripts/render-manifest.mjs', import.meta.url));
const URL_IN = 'https://koinos-test.example.test';
const APP = '99999999-8888-4777-8666-555555555555';

interface Manifest {
  app: { id: string };
  modules: {
    endpoint: Array<{ route: { path: string } }>;
    'jira:globalPage': Array<{ resource: string }>;
  };
  resources: Array<{ key: string; path: string }>;
  remotes: Array<{ baseUrl: string }>;
  permissions: { scopes: string[]; external?: unknown };
}

function render(env: Record<string, string>, dotenv?: string) {
  const dir = mkdtempSync(path.join(tmpdir(), 'koinos-manifest-'));
  const envFile = path.join(dir, '.env');
  writeFileSync(envFile, dotenv ?? '');
  const out = path.join(dir, 'manifest.yml');
  const run = spawnSync(process.execPath, [script, '--env-file', envFile, '--out', out], {
    env: { PATH: process.env.PATH ?? '', ...env },
    encoding: 'utf8',
  });
  return { run, out };
}

describe('manifest rendering', () => {
  let manifest: Manifest;
  beforeAll(() => {
    const { run, out } = render({ KOINOS_PUBLIC_URL: URL_IN, FORGE_APP_ID: APP });
    expect(run.status).toBe(0);
    manifest = parse(readFileSync(out, 'utf8')) as Manifest;
  });

  it('has exactly the five scopes', () => {
    expect(manifest.permissions.scopes.slice().sort()).toEqual(
      [
        'read:app-system-token',
        'read:app-user-token',
        'read:jira-user',
        'read:jira-work',
        'write:jira-work',
      ].sort(),
    );
  });

  it('declares one remote whose baseUrl is the input, and no permissions.external', () => {
    expect(manifest.remotes).toHaveLength(1);
    expect(manifest.remotes[0]?.baseUrl).toBe(URL_IN);
    expect(manifest.permissions.external).toBeUndefined();
  });

  it('endpoint routes equal FORGE_ROUTES plus the API root', () => {
    const paths = manifest.modules.endpoint.map((e) => e.route.path).sort();
    expect(paths).toEqual(['/', ...Object.values(FORGE_ROUTES)].sort());
  });

  it('keeps the resource path of 09 §2.1 and the app id', () => {
    expect(manifest.resources).toEqual([{ key: 'ui', path: '../ui/dist-forge' }]);
    expect(manifest.modules['jira:globalPage'][0]?.resource).toBe('ui');
    expect(manifest.app.id).toBe(`ari:cloud:ecosystem::app/${APP}`);
  });

  it('accepts the app ID in ARI form without doubling the prefix', () => {
    const { run, out } = render({
      KOINOS_PUBLIC_URL: URL_IN,
      FORGE_APP_ID: `ari:cloud:ecosystem::app/${APP}`,
    });
    expect(run.status).toBe(0);
    expect((parse(readFileSync(out, 'utf8')) as Manifest).app.id).toBe(
      `ari:cloud:ecosystem::app/${APP}`,
    );
  });
});

describe('render-manifest.mjs inputs', () => {
  it('a missing variable exits non-zero naming it and printing no value', () => {
    const { run } = render({ FORGE_APP_ID: APP });
    expect(run.status).not.toBe(0);
    expect(run.stderr).toContain('KOINOS_PUBLIC_URL');
    expect(run.stderr + run.stdout).not.toContain(APP);
  });

  it('an explicitly set environment variable wins over .env', () => {
    const { run, out } = render(
      { KOINOS_PUBLIC_URL: URL_IN },
      `KOINOS_PUBLIC_URL=http://localhost:5173\nFORGE_APP_ID=${APP}\n`,
    );
    expect(run.status).toBe(0);
    const m = parse(readFileSync(out, 'utf8')) as Manifest;
    expect(m.remotes[0]?.baseUrl).toBe(URL_IN);
    expect(m.app.id).toContain(APP);
  });
});
