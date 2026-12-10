import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { heartbeatFresh } from './heartbeat-check.js';

const dir = mkdtempSync(join(tmpdir(), 's14a-hb-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

function heartbeat(ageSeconds: number): string {
  const file = join(dir, `hb-${ageSeconds}`);
  writeFileSync(file, 'x');
  const t = new Date(Date.now() - ageSeconds * 1000);
  utimesSync(file, t, t);
  return file;
}

describe('worker healthcheck (unit)', () => {
  it('a fresh heartbeat is healthy', () => {
    expect(heartbeatFresh(heartbeat(5), 60)).toBe(true);
  });

  it('a stale heartbeat is unhealthy', () => {
    expect(heartbeatFresh(heartbeat(120), 60)).toBe(false);
  });

  it('a missing heartbeat is unhealthy', () => {
    expect(heartbeatFresh(join(dir, 'missing'), 60)).toBe(false);
  });

  it('the entry point exits 0 fresh, 1 stale or missing, 1 without arguments', () => {
    const run = (...args: string[]): number => {
      try {
        execFileSync(process.execPath, ['--import', 'tsx', 'src/healthcheck.ts', ...args], {
          cwd: new URL('..', import.meta.url),
          stdio: 'ignore',
        });
        return 0;
      } catch (err) {
        return (err as { status: number }).status;
      }
    };
    expect(run('--heartbeat', heartbeat(1), '60')).toBe(0);
    expect(run('--heartbeat', heartbeat(300), '60')).toBe(1);
    expect(run('--heartbeat', join(dir, 'nope'), '60')).toBe(1);
    expect(run()).toBe(1);
  });
});
