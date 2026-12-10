import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { ESLint, type Linter } from 'eslint';
import { importX } from 'eslint-plugin-import-x';
import tseslint from 'typescript-eslint';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { boundaryConfigs, resolverSettings } from './boundaries.mjs';

let root: string;
let eslint: ESLint;

function touch(rel: string, content = 'export {};\n') {
  const file = path.join(root, rel);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, content);
}

/** Lint `code` as if it were the file `rel`; returns the rule IDs reported. */
async function lint(rel: string, code: string): Promise<string[]> {
  const [result] = await eslint.lintText(code, { filePath: path.join(root, rel) });
  return (result?.messages ?? []).map((m) => m.ruleId ?? `fatal: ${m.message}`);
}

beforeAll(() => {
  root = mkdtempSync(path.join(tmpdir(), 'koinos-lint-'));
  // Files the relative imports below resolve to; the resolver needs them to exist.
  touch('packages/core/src/judgments/index.ts');
  touch('packages/core/src/places/index.ts');
  touch('packages/db/src/index.ts');
  touch('packages/testkit/src/index.ts');
  eslint = new ESLint({
    cwd: root,
    overrideConfigFile: true,
    overrideConfig: [
      {
        files: ['**/*.{ts,tsx}'],
        languageOptions: { parser: tseslint.parser },
        plugins: { 'import-x': importX },
        settings: resolverSettings(),
      },
      ...(boundaryConfigs(root) as unknown as Linter.Config[]),
    ],
  });
});

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

describe('import boundaries (02)', () => {
  it('INV-11 core/authz importing core/judgments is a lint error', async () => {
    const rules = await lint(
      'packages/core/src/authz/check.ts',
      "import { x } from '../judgments/index.js';\nexport const y = x;\n",
    );
    expect(rules).toContain('import-x/no-restricted-paths');
  });

  it.each(['sends', 'tasks', 'handoffs', 'feed', 'decisions', 'watcher'])(
    'INV-11 core/%s may not import judgments either',
    async (dir) => {
      const rules = await lint(
        `packages/core/src/${dir}/a.ts`,
        "import { x } from '../judgments/index.js';\nexport const y = x;\n",
      );
      expect(rules).toContain('import-x/no-restricted-paths');
    },
  );

  it('core may import its other directories, and judgments itself is unrestricted', async () => {
    expect(
      await lint(
        'packages/core/src/authz/a.ts',
        "import { x } from '../places/index.js';\nexport const y = x;\n",
      ),
    ).toEqual([]);
    expect(
      await lint(
        'packages/core/src/judgments/a.ts',
        "import { x } from '../places/index.js';\nexport const y = x;\n",
      ),
    ).toEqual([]);
  });

  it('core/judgments may import ../feed and ../decisions', async () => {
    touch('packages/core/src/feed/index.ts');
    touch('packages/core/src/decisions/index.ts');
    for (const dir of ['feed', 'decisions']) {
      expect(
        await lint(
          'packages/core/src/judgments/b.ts',
          `import { x } from '../${dir}/index.js';\nexport const y = x;\n`,
        ),
      ).toEqual([]);
    }
  });

  it('apps/ui importing @koinos/db is a lint error; @koinos/contracts is allowed', async () => {
    expect(
      await lint(
        'apps/ui/src/a.ts',
        "import { createDb } from '@koinos/db';\nexport { createDb };\n",
      ),
    ).toContain('no-restricted-imports');
    expect(
      await lint(
        'apps/ui/src/a.ts',
        "import { ErrorCode } from '@koinos/contracts';\nexport { ErrorCode };\n",
      ),
    ).toEqual([]);
  });

  it('a relative path into another package is also an error (apps/ui to packages/db)', async () => {
    const rules = await lint(
      'apps/ui/src/a.ts',
      "import { x } from '../../../packages/db/src/index.js';\nexport { x };\n",
    );
    expect(rules).toContain('import-x/no-restricted-paths');
  });

  it('production code importing testkit is a lint error; test files may', async () => {
    const code = "import { fixtures } from '@koinos/testkit';\nexport { fixtures };\n";
    expect(await lint('packages/core/src/a.ts', code)).toContain('no-restricted-imports');
    expect(await lint('apps/web/src/server.ts', code)).toContain('no-restricted-imports');
    expect(await lint('tooling/a.ts', code)).toContain('no-restricted-imports');
    expect(await lint('packages/core/src/a.test.ts', code)).toEqual([]);
    expect(await lint('apps/web/test/a.int.test.ts', code)).toEqual([]);
  });

  it('follows the allowed-imports table: db may not import core, mcp may', async () => {
    const code = "import { x } from '@koinos/core';\nexport { x };\n";
    expect(await lint('packages/db/src/a.ts', code)).toContain('no-restricted-imports');
    expect(
      await lint('packages/contracts/src/a.ts', "import { x } from '@koinos/db';\nexport { x };\n"),
    ).toContain('no-restricted-imports');
    expect(await lint('packages/mcp/src/a.ts', code)).toEqual([]);
    expect(
      await lint('apps/worker/src/a.ts', "import { x } from '@koinos/mcp';\nexport { x };\n"),
    ).toContain('no-restricted-imports');
  });
});
