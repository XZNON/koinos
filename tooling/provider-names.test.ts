import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { ESLint, type Linter } from 'eslint';
import tseslint from 'typescript-eslint';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { providerNameConfigs } from './provider-names.mjs';

let root: string;
let eslint: ESLint;

async function lint(rel: string, code: string): Promise<string[]> {
  const [result] = await eslint.lintText(code, { filePath: path.join(root, rel) });
  return (result?.messages ?? []).map((m) => m.ruleId ?? `fatal: ${m.message}`);
}

beforeAll(() => {
  root = mkdtempSync(path.join(tmpdir(), 'koinos-lint-'));
  eslint = new ESLint({
    cwd: root,
    overrideConfigFile: true,
    overrideConfig: [
      { files: ['**/*.{ts,tsx}'], languageOptions: { parser: tseslint.parser } },
      ...(providerNameConfigs() as unknown as Linter.Config[]),
    ],
  });
});

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

describe('INV-28 provider names', () => {
  it('INV-28 a provider name literal in packages/core is a lint error', async () => {
    expect(await lint('packages/core/src/x.ts', "export const p = 'subq';\n")).toEqual([
      'no-restricted-syntax',
    ]);
  });

  it('INV-28 a model name in a template literal and in a test file is an error', async () => {
    expect(await lint('apps/web/src/x.ts', 'export const m = `use ${1} Savant-1`;\n')).toEqual([
      'no-restricted-syntax',
    ]);
    expect(
      await lint('apps/worker/src/x.test.ts', "export const m = 'openrouter/auto';\n"),
    ).toEqual(['no-restricted-syntax']);
  });

  it('INV-28 the openrouter literal is allowed only in packages/gateway', async () => {
    expect(await lint('packages/gateway/src/y.ts', "export const p = 'openrouter';\n")).toEqual([]);
    expect(await lint('packages/core/src/y.ts', "export const p = 'openrouter';\n")).toEqual([
      'no-restricted-syntax',
    ]);
  });

  it('INV-28 the same literal in packages/gateway is allowed', async () => {
    expect(await lint('packages/gateway/src/x.ts', "export const p = 'subq';\n")).toEqual([]);
    expect(await lint('packages/gateway/test/x.test.ts', "export const p = 'savant';\n")).toEqual(
      [],
    );
  });

  it('words that merely contain a name are not matched', async () => {
    expect(await lint('packages/core/src/x.ts', "export const p = 'snapshot';\n")).toEqual([]);
  });
});
