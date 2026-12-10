import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// ops/backup.sh (12 section 5) against a fake `docker` and `rclone` on PATH: no Docker, no network.

const script = fileURLToPath(new URL('../ops/backup.sh', import.meta.url));
const work = mkdtempSync(join(tmpdir(), 's14a-backup-'));
const bin = join(work, 'bin');
const calls = join(work, 'calls.log');

beforeAll(() => {
  mkdirSync(bin);
  // `docker compose ... exec -T postgres pg_dump|pg_restore`: a dump for pg_dump, a list for pg_restore.
  writeFileSync(
    join(bin, 'docker'),
    '#!/usr/bin/env bash\necho "docker $*" >> "$CALLS"\ncase "$*" in\n  *pg_dump*) echo "FAKE-DUMP" ;;\n  *pg_restore*) cat >/dev/null; [ "${FAKE_RESTORE_FAILS:-}" = 1 ] && exit 1; echo "; TOC" ;;\nesac\n',
  );
  writeFileSync(join(bin, 'rclone'), '#!/usr/bin/env bash\necho "rclone $*" >> "$CALLS"\n');
  chmodSync(join(bin, 'docker'), 0o755);
  chmodSync(join(bin, 'rclone'), 0o755);
});
afterAll(() => rmSync(work, { recursive: true, force: true }));

function run(dir: string, extra: Record<string, string>) {
  // The path separator of PATH follows the platform; `bash` resolves through the same PATH.
  const sep = process.platform === 'win32' ? ';' : ':';
  return spawnSync('bash', [script.replace(/\\/g, '/')], {
    encoding: 'utf8',
    env: {
      ...process.env,
      PATH: `${bin}${sep}${process.env.PATH ?? ''}`,
      CALLS: calls.replace(/\\/g, '/'),
      KOINOS_BACKUP_DIR: dir.replace(/\\/g, '/'),
      KOINOS_BACKUP_REMOTE: '',
      SECRET_CANARY: 'canary-value-9',
      ...extra,
    },
  });
}

function seed(dir: string, n: number): void {
  mkdirSync(dir, { recursive: true });
  for (let i = 1; i <= n; i++) {
    writeFileSync(join(dir, `koinos-2026-01-${String(i).padStart(2, '0')}.dump`), 'old');
  }
}

describe('ops/backup.sh (unit)', () => {
  it('with the remote unset it warns, exits 0, writes the dump and keeps exactly 14 dailies out of 16', () => {
    const dir = join(work, 'a');
    seed(dir, 16);
    const r = run(dir, { KOINOS_BACKUP_DATE: '2026-02-04' }); // a Wednesday
    expect(r.status).toBe(0);
    expect(r.stderr).toMatch(/KOINOS_BACKUP_REMOTE is not set/);
    const files = readdirSync(dir).sort();
    expect(files).toHaveLength(14);
    expect(files).toContain('koinos-2026-02-04.dump');
    expect(files).not.toContain('koinos-2026-01-03.dump');
    expect(files).toContain('koinos-2026-01-04.dump');
    expect(`${r.stdout}${r.stderr}`).not.toContain('canary-value-9');
  });

  it('on Sunday with a remote set it copies the dump with rclone', () => {
    const dir = join(work, 'b');
    seed(dir, 1);
    const r = run(dir, { KOINOS_BACKUP_DATE: '2026-02-01', KOINOS_BACKUP_REMOTE: 'remote:bucket' });
    expect(r.status).toBe(0);
    expect(r.stderr).not.toMatch(/not set/);
    const log = readFileSync(calls, 'utf8');
    expect(log).toMatch(/rclone copy .*koinos-2026-02-01\.dump remote:bucket/);
  });

  it('a dump that fails verification exits non-zero and is not kept', () => {
    const dir = join(work, 'c');
    seed(dir, 1);
    const r = run(dir, { KOINOS_BACKUP_DATE: '2026-02-04', FAKE_RESTORE_FAILS: '1' });
    expect(r.status).not.toBe(0);
    expect(readdirSync(dir)).toEqual(['koinos-2026-01-01.dump']);
  });
});
