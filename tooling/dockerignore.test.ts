import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/** A minimal `.dockerignore` matcher: last matching pattern wins, `!` re-includes, a directory pattern covers its contents. */
function ignored(path: string, patterns: string[]): boolean {
  let result = false;
  for (const raw of patterns) {
    const negate = raw.startsWith('!');
    const glob = negate ? raw.slice(1) : raw;
    const source = glob
      .split('**/')
      .map((part) => part.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*'))
      .join('(?:.*/)?');
    if (new RegExp(`^${source}(?:/.*)?$`).test(path)) result = !negate;
  }
  return result;
}

const patterns = readFileSync(new URL('../.dockerignore', import.meta.url), 'utf8')
  .split('\n')
  .map((l) => l.trim())
  .filter((l) => l !== '' && !l.startsWith('#'));

describe('.dockerignore (unit)', () => {
  it('no secret env file reaches the image build context', () => {
    const secrets = [
      '.env',
      '.env.local',
      'ops/.env',
      'ops/env/web.env',
      'ops/env/worker.env',
      'ops/env/postgres.env',
      'apps/web/.env',
      'apps/web/.env.production',
      'packages/db/.env',
    ];
    expect(secrets.filter((p) => !ignored(p, patterns))).toEqual([]);
  });

  it('.env.example files stay in the context', () => {
    expect(ignored('.env.example', patterns)).toBe(false);
    expect(ignored('ops/env/web.env.example', patterns)).toBe(true); // under ops/env: not needed in an image
    expect(ignored('apps/web/.env.example', patterns)).toBe(false);
  });

  it('source and config are still copied', () => {
    for (const p of ['config/models.yaml', 'apps/worker/src/main.ts', 'package.json']) {
      expect(ignored(p, patterns)).toBe(false);
    }
  });
});
