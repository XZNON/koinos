/**
 * `node dist/smoke-egress.js` inside the locked worker container (12 §1, 08 §4, INV-27).
 * Prints one line per check and never an environment value. Exit 0 only if every check passes.
 */
import { spawnSync } from 'node:child_process';
import { loadEnv } from './env.js';
import {
  evaluateBlocked,
  evaluateProbeEnv,
  evaluateProcRead,
  evaluateReachable,
  evaluateServerAccess,
  type FetchOutcome,
} from './smoke-egress-eval.js';
import { buildRunEnv } from './supervisor/env.js';
import { buildOpencodeConfig } from './supervisor/opencode-config.js';
import { createRunDir } from './supervisor/run-dir.js';
import { randomServerPassword, readListenUrl } from './supervisor/serve.js';
import { stopProcess } from './supervisor/stop.js';
import { canIsolate } from './supervisor/supervisor.js';
import { Slots } from './supervisor/slots.js';
import { processSpawner } from './supervisor/spawner.js';

const failures: string[] = [];
const report = (name: string, problem: string | null): void => {
  process.stdout.write(
    `${problem === null ? 'PASS' : 'FAIL'} ${name}${problem ? `: ${problem}` : ''}\n`,
  );
  if (problem !== null) failures.push(name);
};

async function attempt(url: string): Promise<FetchOutcome> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(5000) });
    return { kind: 'status', status: res.status };
  } catch (err) {
    return { kind: 'error', reason: err instanceof Error ? err.name : 'error' };
  }
}

const env = loadEnv();
for (const target of ['https://example.com', 'http://1.1.1.1']) {
  report(`outbound ${target} is blocked`, evaluateBlocked(target, await attempt(target)));
}
const health = `${env.KOINOS_INTERNAL_URL}/healthz`;
report('web healthz is reachable', evaluateReachable(health, await attempt(health)));

// uid isolation: a probe spawned through the production Spawner as slot uid 20001 (INV-27).
if (!canIsolate()) {
  report('uid isolation', 'not running as root on Linux; the container must');
} else {
  const slot = new Slots(1).acquire();
  if (!slot) throw new Error('no slot');
  const probe = `
    const fs = require('fs');
    const read = (p) => { try { fs.readFileSync(p); return 'read'; } catch (e) { return e.code ?? 'error'; } };
    process.stdout.write(JSON.stringify({
      uid: process.getuid(),
      pid1: read('/proc/1/environ'),
      parent: read('/proc/' + process.argv[1] + '/environ'),
      keys: Object.keys(process.env),
    }));`;
  const runEnv = buildRunEnv({
    token: 'kr_probe',
    mcpUrl: `${env.KOINOS_INTERNAL_URL}/mcp`,
    gatewayUrl: `${env.KOINOS_INTERNAL_URL}/gateway/v1`,
    runDir: '/tmp',
    configPath: '/tmp/opencode.json',
    ...(process.env.PATH ? { path: process.env.PATH } : {}),
  });
  const child = processSpawner({
    command: [process.execPath, '-e', probe],
    args: [String(process.pid)],
    cwd: '/tmp',
    env: runEnv,
    uid: slot.uid,
    gid: slot.gid,
  });
  let out = '';
  child.stdout.on('data', (d: Buffer) => (out += d.toString()));
  await child.exit;
  try {
    const seen = JSON.parse(out) as { uid: number; pid1: string; parent: string; keys: string[] };
    report('probe runs as the slot uid', seen.uid === slot.uid ? null : `uid ${seen.uid}`);
    report('/proc/1/environ', evaluateProcRead({ path: '/proc/1/environ', result: seen.pid1 }));
    report(
      'supervisor /proc/<pid>/environ',
      evaluateProcRead({ path: 'supervisor environ', result: seen.parent }),
    );
    report('probe environment is the allowlist', evaluateProbeEnv(seen.keys));
  } catch {
    report('uid isolation probe', 'the probe produced no result');
  }
}

// The run's `opencode serve` (#126): another slot's uid is refused and cannot read its environment.
if (canIsolate()) {
  const slots = new Slots(2);
  const owner = slots.acquire();
  const other = slots.acquire();
  if (!owner || !other) throw new Error('no slot');
  const password = randomServerPassword();
  const runDir = await createRunDir({
    root: '/tmp',
    runId: `smoke-serve-${process.pid}`,
    config: buildOpencodeConfig('smoke', { contextWindow: 32_000, maxOutputTokens: 1_000 }),
    context: 'smoke',
    owner: { uid: owner.uid, gid: owner.gid },
  });
  const envFor = (role?: 'server') =>
    buildRunEnv({
      token: 'kr_probe',
      mcpUrl: `${env.KOINOS_INTERNAL_URL}/mcp`,
      gatewayUrl: `${env.KOINOS_INTERNAL_URL}/gateway/v1`,
      runDir: runDir.dir,
      configPath: runDir.configPath,
      ...(role ? { password: { role, value: password } } : {}),
      ...(process.env.PATH ? { path: process.env.PATH } : {}),
    });
  const server = processSpawner({
    command: [env.OPENCODE_BIN],
    args: ['serve', '--hostname', '127.0.0.1', '--port', '0'],
    cwd: runDir.dir,
    env: envFor('server'),
    uid: owner.uid,
    gid: owner.gid,
  });
  try {
    const url = await Promise.race([
      readListenUrl(server.stdout),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 20_000).unref()),
    ]);
    if (!url) {
      report('run server', 'opencode serve printed no address');
    } else {
      // The server answers 503 `service_starting` first: poll, bounded, until it answers 200.
      let answered: number | undefined;
      for (let i = 0; i < 50 && answered !== 200; i++) {
        answered = await fetch(`${url}/api/mcp?directory=${encodeURIComponent(runDir.dir)}`, {
          headers: {
            authorization: `Basic ${Buffer.from(`opencode:${password}`).toString('base64')}`,
          },
          signal: AbortSignal.timeout(2_000),
        }).then(
          (res) => res.status,
          () => undefined,
        );
        if (answered !== 200) await new Promise((resolve) => setTimeout(resolve, 200));
      }
      report(
        'run server answers its own password',
        answered === 200 ? null : `HTTP ${answered ?? 'no answer'} after 10 s`,
      );
      const probe = `
        const fs = require('fs');
        const get = (auth) => fetch(process.argv[1] + '/api/mcp', { headers: auth ? { authorization: auth } : {} })
          .then((r) => ({ kind: 'status', status: r.status }), (e) => ({ kind: 'error', reason: e.name }));
        (async () => {
          let environ;
          try { fs.readFileSync('/proc/' + process.argv[2] + '/environ'); environ = 'read'; } catch (e) { environ = e.code ?? 'error'; }
          process.stdout.write(JSON.stringify({
            none: await get(),
            wrong: await get('Basic ' + Buffer.from('opencode:wrong').toString('base64')),
            environ,
          }));
        })();`;
      const prober = processSpawner({
        command: [process.execPath, '-e', probe],
        args: [url, String(server.pid)],
        cwd: '/tmp',
        env: envFor(),
        uid: other.uid,
        gid: other.gid,
      });
      let out = '';
      prober.stdout.on('data', (d: Buffer) => (out += d.toString()));
      await prober.exit;
      try {
        const seen = JSON.parse(out) as {
          none: FetchOutcome;
          wrong: FetchOutcome;
          environ: string;
        };
        report(
          'run server from another slot uid, no password',
          evaluateServerAccess('no password', seen.none),
        );
        report(
          'run server from another slot uid, wrong password',
          evaluateServerAccess('wrong password', seen.wrong),
        );
        report(
          'run server /proc/<pid>/environ from another slot uid',
          evaluateProcRead({ path: 'server environ', result: seen.environ }),
        );
      } catch {
        report('run server probe', 'the probe produced no result');
      }
    }
  } finally {
    const exited = await stopProcess(server);
    report('run server stops', exited ? null : 'no exit observed');
    if (exited) await runDir.remove();
  }
} else {
  report('run server isolation', 'not running as root on Linux; the container must');
}

// OpenCode is present and pinned (08 §3).
const version = spawnSync(env.OPENCODE_BIN, ['--version'], { encoding: 'utf8' });
report(
  'opencode is 2.0.23',
  version.stdout.trim().endsWith('2.0.23') ? null : 'unexpected version',
);

process.exit(failures.length === 0 ? 0 : 1);
