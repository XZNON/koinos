import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CORE_SRC = path.join(ROOT, 'packages/core/src');
const JUDGMENTS = path.join(CORE_SRC, 'judgments');
const FREE_DIRS = ['authz', 'sends', 'tasks', 'handoffs', 'feed', 'decisions', 'watcher'];
const SPECIFIER = /(?:import|export)\s[^'"]*?from\s*['"]([^'"]+)['"]|import\s*['"]([^'"]+)['"]/g;

function sources(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = path.join(dir, name);
    if (statSync(p).isDirectory()) out.push(...sources(p));
    else if (p.endsWith('.ts') && !/\.(int\.)?test\.ts$/.test(p)) out.push(p);
  }
  return out;
}

function specifiers(file: string): string[] {
  const text = readFileSync(file, 'utf8');
  return [...text.matchAll(SPECIFIER)].map((m) => m[1] ?? m[2] ?? '');
}

/** The source file a relative or `@koinos/core` specifier names, or null for other packages. */
function resolveSpecifier(from: string, spec: string): string | null {
  const base =
    spec === '@koinos/core'
      ? path.join(CORE_SRC, 'index.ts')
      : spec.startsWith('.')
        ? path.resolve(path.dirname(from), spec.replace(/\.js$/, ''))
        : null;
  if (!base) return null;
  for (const c of [base, `${base}.ts`, path.join(base, 'index.ts')]) {
    if (existsSync(c) && statSync(c).isFile()) return c;
  }
  return null;
}

describe('INV-11 judgments are advisory only', () => {
  it('INV-11 no module under core/{authz,sends,tasks,handoffs,feed,decisions,watcher} reaches core/judgments transitively', () => {
    const offenders: string[] = [];
    for (const dir of FREE_DIRS) {
      for (const start of sources(path.join(CORE_SRC, dir))) {
        const seen = new Set<string>();
        const stack = [start];
        while (stack.length > 0) {
          const file = stack.pop() as string;
          if (seen.has(file)) continue;
          seen.add(file);
          if (file.startsWith(JUDGMENTS + path.sep)) {
            offenders.push(`${path.relative(ROOT, start)} -> ${path.relative(ROOT, file)}`);
            break;
          }
          for (const spec of specifiers(file)) {
            const next = resolveSpecifier(file, spec);
            if (next) stack.push(next);
          }
        }
      }
    }
    expect(offenders).toEqual([]);
    // The walk reads the whole core source tree; on a loaded machine it can exceed the 5 s default.
  }, 60_000);

  it('INV-11 the trigger in core/feed imports only @koinos/db, @koinos/contracts and kysely', () => {
    const file = path.join(CORE_SRC, 'feed/judgment-trigger.ts');
    const allowed = new Set(['@koinos/db', '@koinos/contracts', 'kysely']);
    expect(specifiers(file).filter((s) => !allowed.has(s))).toEqual([]);
  });
});
