#!/usr/bin/env node
// Restore rehearsal (12 section 5). Local and CI only, never on the VM: it needs the local stack
// (ops/compose.local.yaml) up and migrated, writes a claimed job into it, runs ops/backup.sh against
// it, restores the dump into a scratch compose project `koinos-restore`, runs `migrate` and
// `restore-fixup` there, and asserts with psql. Prints PASS/FAIL lines, never an environment value.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const files = (process.env.KOINOS_REHEARSAL_COMPOSE ?? 'ops/compose.yaml,ops/compose.local.yaml')
  .split(',')
  .filter(Boolean);
const env = { ...process.env, KOINOS_DOMAIN: process.env.KOINOS_DOMAIN ?? 'localhost' };
const fileArgs = files.flatMap((f) => ['-f', f]);
const compose = (project, args, input) =>
  execFileSync('docker', ['compose', '-p', project, ...fileArgs, ...args], {
    encoding: 'utf8',
    env,
    ...(input === undefined ? {} : { input }),
    maxBuffer: 256 * 1024 * 1024,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
const sql = (project, query) =>
  compose(project, [
    'exec',
    '-T',
    'postgres',
    'psql',
    '-U',
    'postgres',
    '-d',
    'koinos',
    '-At',
    '-c',
    query,
  ]).trim();

let failed = false;
const check = (ok, msg) => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${msg}`);
  if (!ok) failed = true;
};

const dir = mkdtempSync(join(tmpdir(), 'koinos-rehearsal-'));
try {
  // 1. Something a restore must repair: a job a dead worker had claimed.
  sql(
    'koinos',
    "INSERT INTO job (lane, kind, payload, state, locked_until) VALUES ('web', 'noop', '{}', 'claimed', now() + interval '1 minute')",
  );
  check(
    Number(sql('koinos', "SELECT count(*) FROM job WHERE state = 'claimed'")) >= 1,
    'source has a claimed job',
  );

  // 2. Back up the running stack.
  execFileSync('bash', ['ops/backup.sh'], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...env,
      KOINOS_BACKUP_DIR: dir,
      KOINOS_COMPOSE_FILES: files.join(' '),
      KOINOS_BACKUP_REMOTE: '',
    },
  });
  const dump = readdirSync(dir).find((f) => f.endsWith('.dump'));
  check(dump !== undefined, 'backup.sh wrote a verified dump');

  // 3. Restore into a scratch project, then the documented steps.
  compose('koinos-restore', ['up', '-d', '--wait', 'postgres']);
  const { readFileSync } = await import('node:fs');
  const dumpBytes = readFileSync(join(dir, dump));
  execFileSync(
    'docker',
    [
      'compose',
      '-p',
      'koinos-restore',
      ...fileArgs,
      'exec',
      '-T',
      'postgres',
      'pg_restore',
      '-U',
      'postgres',
      '--clean',
      '--if-exists',
      '-d',
      'koinos',
    ],
    { env, input: dumpBytes, maxBuffer: 256 * 1024 * 1024, stdio: ['pipe', 'pipe', 'pipe'] },
  );
  check(
    Number(sql('koinos-restore', "SELECT count(*) FROM job WHERE state = 'claimed'")) >= 1,
    'restore carried the claimed job over',
  );
  compose('koinos-restore', ['run', '--rm', '--no-deps', 'web', 'koinos', 'migrate']);
  const fix = compose('koinos-restore', [
    'run',
    '--rm',
    '--no-deps',
    'web',
    'koinos',
    'restore-fixup',
  ]);
  check(/restore-fixup actions=\d+ runs=\d+ jobs=\d+/.test(fix), 'restore-fixup ran');

  // 4. The repaired state.
  check(
    sql('koinos-restore', "SELECT count(*) FROM job WHERE state = 'claimed'") === '0',
    'no claimed job remains',
  );
  check(
    sql(
      'koinos-restore',
      "SELECT count(*) FROM run WHERE state IN ('starting','running','paused_provider')",
    ) === '0',
    'no live run remains',
  );
  check(
    sql('koinos-restore', "SELECT count(*) FROM action WHERE state = 'dispatching'") === '0',
    'no dispatching action remains',
  );
} catch (err) {
  console.log(`FAIL rehearsal aborted: ${String(err.message ?? err).split('\n')[0]}`);
  failed = true;
} finally {
  try {
    compose('koinos-restore', ['down', '-v', '--remove-orphans']);
  } catch {
    // nothing to clean
  }
  rmSync(dir, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
