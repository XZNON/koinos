// SessionStart(compact) hook: re-inject the coordination status after compaction.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export function firstLines(text, n = 60) {
  return text.split(/\r?\n/).slice(0, n).join('\n');
}

async function main() {
  let data = {};
  try {
    let raw = '';
    for await (const chunk of process.stdin) raw += chunk;
    data = JSON.parse(raw);
  } catch {}
  let root = process.env.CLAUDE_PROJECT_DIR;
  if (!root) {
    const top = spawnSync('git', ['-C', data.cwd || process.cwd(), 'rev-parse', '--show-toplevel'], {
      encoding: 'utf8',
    });
    if (top.status === 0) root = top.stdout.trim();
  }
  if (!root) process.exit(0);
  try {
    const text = fs.readFileSync(path.join(root, 'docs', 'STATUS.md'), 'utf8');
    process.stdout.write(`Koinos status (docs/STATUS.md, first 60 lines):\n${firstLines(text)}\n`);
  } catch {}
  process.exit(0);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
