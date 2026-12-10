import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const root = new URL('../', import.meta.url);
const read = (rel: string): string => readFileSync(new URL(rel, root), 'utf8');

/** Names set in an example file, active (`KEY=`) or commented out (`# KEY=`), with the active value. */
function names(rel: string): Map<string, string | null> {
  const out = new Map<string, string | null>();
  for (const line of read(rel).split('\n')) {
    const m = /^(#\s*)?([A-Z][A-Z0-9_]*)=(.*)$/.exec(line);
    if (m?.[2]) out.set(m[2], m[1] ? null : (m[3] ?? ''));
  }
  return out;
}

/** The keys of the `z.object({ ... })` literal of an env module (top-level `KEY:` lines). */
function schemaKeys(rel: string): string[] {
  const text = read(rel);
  const start = text.indexOf('z.object({');
  const end = text.indexOf('\n});', start);
  return [...text.slice(start, end).matchAll(/^ {2}([A-Z][A-Z0-9_]+):/gm)].map((m) => m[1]!);
}

/** Variable names in the first column of the 12 section 2 table, with the services column. */
function specRows(): { name: string; services: string }[] {
  const section = read('docs/spec/12-ops.md').split('## 2. Environment')[1]!.split('## 3.')[0]!;
  const rows: { name: string; services: string }[] = [];
  for (const line of section.split('\n')) {
    const cells = line.split('|').map((c) => c.trim());
    if (cells.length < 6 || !cells[1]?.startsWith('`')) continue;
    for (const n of cells[1].matchAll(/`([A-Z][A-Z0-9_]+)`/g)) {
      rows.push({ name: n[1]!, services: cells[2]! });
    }
  }
  return rows;
}

const SECRETS = [
  'DATABASE_URL',
  'KOINOS_SERVICE_TOKEN',
  'SUBQ_API_KEY',
  'OPENROUTER_API_KEY',
  'POSTGRES_PASSWORD',
  'KOINOS_FAKE_PROVIDER_KEY',
  'KOINOS_FAKE_PROVIDER2_KEY',
];

const web = names('ops/env/web.env.example');
const worker = names('ops/env/worker.env.example');
const postgres = names('ops/env/postgres.env.example');
const compose = names('ops/.env.example');

describe('env examples (unit)', () => {
  it('every key of the web and worker env schemas is in the matching example', () => {
    const webKeys = schemaKeys('apps/web/src/env.ts');
    const workerKeys = schemaKeys('apps/worker/src/env.ts');
    expect(webKeys.length).toBeGreaterThan(10);
    expect(workerKeys.length).toBeGreaterThan(5);
    for (const k of webKeys) expect(web.has(k), `web ${k}`).toBe(true);
    for (const k of workerKeys) expect(worker.has(k), `worker ${k}`).toBe(true);
  });

  it('every 12 section 2 row is in the example of each service it names', () => {
    const byService: Record<string, Map<string, string | null>> = {
      web,
      worker,
      postgres,
      caddy: compose,
    };
    const rows = specRows();
    expect(rows.length).toBeGreaterThan(20);
    for (const { name, services } of rows) {
      for (const svc of Object.keys(byService)) {
        if (services.split(/[ ,()]+/).includes(svc)) {
          expect(byService[svc]!.has(name), `${svc} ${name}`).toBe(true);
        }
      }
    }
  });

  it('the new variables are present', () => {
    expect(web.has('KOINOS_TRUST_PROXY_HOPS')).toBe(true);
    expect(compose.has('KOINOS_DOMAIN')).toBe(true);
    expect(compose.has('KOINOS_BACKUP_REMOTE')).toBe(true);
    expect(compose.has('KOINOS_BACKUP_DIR')).toBe(true);
  });

  it('secret names carry empty values', () => {
    for (const file of [web, worker, postgres]) {
      for (const k of SECRETS) {
        const v = file.get(k);
        if (v !== undefined && v !== null) expect(v, k).toBe('');
      }
    }
    expect(web.get('KOINOS_SERVICE_TOKEN')).toBe('');
    expect(postgres.get('POSTGRES_PASSWORD')).toBe('');
  });

  it('both provider keys of the shipped models.yaml are marked required', () => {
    const text = read('ops/env/web.env.example');
    for (const k of ['SUBQ_API_KEY', 'OPENROUTER_API_KEY']) {
      expect(text).toMatch(new RegExp(`#[^\\n]*required[^\\n]*\\n(#[^\\n]*\\n)*${k}=\\n`, 'i'));
    }
  });

  it('the public URL comments name the dev and production hosts', () => {
    const text = read('ops/env/web.env.example');
    expect(text).toContain('https://koinos-dev.xznon.online');
    expect(text).toContain('https://koinos.xznon.online');
  });

  it('git ignores the real env files and not the examples', () => {
    const ignored = (p: string): boolean => {
      try {
        execFileSync('git', ['check-ignore', '-q', p], { cwd: root });
        return true;
      } catch {
        return false;
      }
    };
    for (const p of ['ops/env/web.env', 'ops/env/worker.env', 'ops/env/postgres.env', 'ops/.env']) {
      expect(ignored(p), p).toBe(true);
    }
    for (const p of [
      'ops/env/web.env.example',
      'ops/env/worker.env.example',
      'ops/env/postgres.env.example',
      'ops/.env.example',
    ]) {
      expect(ignored(p), p).toBe(false);
    }
  });
});
