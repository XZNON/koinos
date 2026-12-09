// PostToolUse(Edit|Write) hook: format the touched file with the repo's prettier. Never blocks.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** Locate prettier under a repo root, or null. */
export function prettierBin(root, platform = process.platform, exists = fs.existsSync) {
  const name = platform === 'win32' ? 'prettier.cmd' : 'prettier';
  const p = path.join(root, 'node_modules', '.bin', name);
  return exists(p) ? p : null;
}

/** Resolve the file to format against cwd. */
export function targetFile(filePath, cwd) {
  if (!filePath) return null;
  return path.resolve(cwd || '.', filePath);
}

async function main() {
  try {
    let raw = '';
    for await (const chunk of process.stdin) raw += chunk;
    const data = JSON.parse(raw);
    const cwd = data.cwd || process.cwd();
    const file = targetFile(data?.tool_input?.file_path, cwd);
    if (!file) process.exit(0);
    const top = spawnSync('git', ['-C', path.dirname(file), 'rev-parse', '--show-toplevel'], {
      encoding: 'utf8',
    });
    if (top.status !== 0) process.exit(0);
    const bin = prettierBin(top.stdout.trim());
    if (!bin) process.exit(0);
    spawnSync(bin, ['--write', '--ignore-unknown', file], {
      stdio: 'ignore',
      shell: process.platform === 'win32',
    });
  } catch {}
  process.exit(0);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
