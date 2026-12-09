// PreToolUse(Write|Edit) hook for the planner: only paths under <repo root>/docs/ are allowed.
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const norm = (p) => {
  let s = p.replace(/\\/g, '/');
  s = path.posix.normalize(s);
  if (/^[A-Za-z]:\//.test(s)) s = s[0].toLowerCase() + s.slice(1);
  return s.replace(/\/+$/, '');
};

/**
 * @param {string|undefined} filePath
 * @param {string} root repo root (absolute)
 * @param {string} [cwd] base for relative file paths
 */
export function isDocsPath(filePath, root, cwd = root) {
  if (!filePath) return false;
  const r = norm(root);
  const isAbs = (p) => /^([A-Za-z]:)?[\\/]/.test(p);
  const joined = isAbs(filePath) ? norm(filePath) : norm(`${norm(cwd)}/${filePath.replace(/\\/g, '/')}`);
  const prefix = `${r}/docs/`;
  const cmp = (s) => (/^[a-z]:\//.test(r) ? s.toLowerCase() : s);
  return cmp(joined).startsWith(cmp(prefix));
}

async function main() {
  let raw = '';
  for await (const chunk of process.stdin) raw += chunk;
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    process.exit(0);
  }
  const cwd = data.cwd || process.cwd();
  const top = spawnSync('git', ['-C', cwd, 'rev-parse', '--show-toplevel'], { encoding: 'utf8' });
  const root = top.status === 0 ? top.stdout.trim() : cwd;
  const file = data?.tool_input?.file_path;
  if (isDocsPath(file, root, cwd)) process.exit(0);
  process.stderr.write(`Blocked: planner may write only under docs/ (got ${file ?? 'no path'})\n`);
  process.exit(2);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
