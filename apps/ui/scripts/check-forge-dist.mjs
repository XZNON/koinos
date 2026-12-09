// Checks the Forge Custom UI build (09 §2.1, §5): relative asset URLs and no remote script.
// Run after `vite build --mode forge`: node apps/ui/scripts/check-forge-dist.mjs [dist-forge]
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), '..', 'dist-forge');
const html = readFileSync(join(dir, 'index.html'), 'utf8');

const problems = [];
for (const match of html.matchAll(/<(script|link)\b[^>]*>/gi)) {
  const tag = match[0];
  const url = /\b(?:src|href)\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1];
  if (url === undefined) continue;
  if (/^(?:[a-z][a-z0-9+.-]*:)?\/\//i.test(url)) problems.push(`remote URL: ${url}`);
  else if (url.startsWith('/')) problems.push(`absolute URL (must be relative): ${url}`);
}
if (!/<script\b[^>]*\bsrc=/i.test(html)) problems.push('no script entry found');

if (problems.length > 0) {
  console.error(`dist-forge/index.html is not Forge-safe:\n- ${problems.join('\n- ')}`);
  process.exit(1);
}
console.log('dist-forge/index.html: relative assets, no remote script');
