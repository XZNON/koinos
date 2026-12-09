// Regenerates packages/db/src/schema.ts from the migrated database named by DATABASE_URL.
// Run `pnpm db:migrate` first. The output is committed; CI-style check: `git diff --exit-code packages/db/src/schema.ts`.
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dbPkg = path.join(root, 'packages', 'db');
const require = createRequire(path.join(dbPkg, 'package.json'));
const bin = require.resolve('kysely-codegen/dist/cli/bin.js');

if (!process.env.DATABASE_URL) {
  console.error('DATABASE_URL is not set');
  process.exit(1);
}

const result = spawnSync(
  process.execPath,
  [
    bin,
    '--dialect',
    'postgres',
    '--url',
    'env(DATABASE_URL)',
    '--exclude-pattern',
    'pgmigrations',
    '--out-file',
    path.join(dbPkg, 'src', 'schema.ts'),
  ],
  { cwd: dbPkg, stdio: 'inherit' },
);
process.exit(result.status ?? 1);
