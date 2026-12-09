// Renders apps/forge/manifest.yml from manifest.template.yml (09 §2.1, 02 `forge:manifest`).
// Values come from the environment, else from `.env`; a variable set in the environment wins.
// Never prints a value: a missing variable is reported by name only.
//   node apps/forge/scripts/render-manifest.mjs [--env-file <path>] [--out <path>]
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const forgeDir = path.resolve(here, '..');
const repoRoot = path.resolve(forgeDir, '..', '..');

const args = process.argv.slice(2);
const arg = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const envFile = arg('--env-file', path.join(repoRoot, '.env'));
const outFile = arg('--out', path.join(forgeDir, 'manifest.yml'));

const REQUIRED = ['KOINOS_PUBLIC_URL', 'FORGE_APP_ID'];
const APP_ARI_PREFIX = 'ari:cloud:ecosystem::app/';

function parseDotenv(file) {
  const values = {};
  if (!existsSync(file)) return values;
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (!m || line.trimStart().startsWith('#')) continue;
    values[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
  }
  return values;
}

const fromFile = parseDotenv(envFile);
const value = (name) => {
  const set = process.env[name];
  return set !== undefined && set !== '' ? set : fromFile[name];
};

const missing = REQUIRED.filter((name) => !value(name));
if (missing.length > 0) {
  process.stderr.write(`Missing: ${missing.join(', ')}\n`);
  process.exit(1);
}

let appId = value('FORGE_APP_ID');
if (appId.startsWith(APP_ARI_PREFIX)) appId = appId.slice(APP_ARI_PREFIX.length);
const baseUrl = value('KOINOS_PUBLIC_URL').replace(/\/+$/, '');

const template = readFileSync(path.join(forgeDir, 'manifest.template.yml'), 'utf8');
const rendered = template
  .replaceAll('${FORGE_APP_ID}', () => appId)
  .replaceAll('${KOINOS_PUBLIC_URL}', () => baseUrl);
writeFileSync(outFile, rendered);
process.stdout.write(`Rendered ${path.relative(process.cwd(), outFile) || outFile}\n`);
