// Stop hook for the implementer: run the repo's checks, block stopping on failure.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const CHECK_SCRIPTS = ['typecheck', 'lint', 'test:unit'];

/**
 * @param {{scripts: Record<string,string>}} pkg
 * @param {(name: string) => {status: number, output: string}} run
 * @returns {{code: number, message?: string}}
 */
export function runChecks(pkg, run) {
  const scripts = pkg?.scripts ?? {};
  for (const name of CHECK_SCRIPTS) {
    if (!(name in scripts)) continue;
    const r = run(name);
    if (r.status !== 0) {
      const tail = r.output.split(/\r?\n/).slice(-40).join('\n');
      return { code: 2, message: `pnpm -s run ${name} failed:\n${tail}` };
    }
  }
  return { code: 0 };
}

function git(cwd, args) {
  const r = spawnSync('git', ['-C', cwd, ...args], { encoding: 'utf8' });
  return r.status === 0 ? r.stdout.trim() : null;
}

async function main() {
  let raw = '';
  for await (const chunk of process.stdin) raw += chunk;
  let data = {};
  try {
    data = JSON.parse(raw);
  } catch {}
  const cwd = data.cwd || process.cwd();
  const root = git(cwd, ['rev-parse', '--show-toplevel']);
  if (!root) process.exit(0);
  const pkgPath = path.join(root, 'package.json');
  if (!fs.existsSync(pkgPath)) process.exit(0);
  let pkg;
  try {
    pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
  } catch {
    process.exit(0);
  }
  // stop_hook_active does not change the outcome: failing checks always block;
  // the implementer's maxTurns bounds the loop.
  const result = runChecks(pkg, (name) => {
    const r = spawnSync('pnpm', ['-s', 'run', name], {
      cwd: root,
      encoding: 'utf8',
      shell: process.platform === 'win32',
    });
    return { status: r.status ?? 1, output: `${r.stdout ?? ''}${r.stderr ?? ''}` };
  });
  if (result.code !== 0) process.stderr.write(`${result.message}\n`);
  process.exit(result.code);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
