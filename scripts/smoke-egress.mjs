#!/usr/bin/env node
// `pnpm smoke:egress [-- --turn]` (12 §1, 08 §4, INV-27). Runs docker from Node because Git Bash
// rewrites container paths. Prints one line per check, never an environment value, and exits
// non-zero on the first failure.
//
//   default : production compose file only; worker-side checks (outside hosts blocked, web reachable, uid isolation), then web reaches example.com
//   --local : add ops/compose.local.yaml (the local stack)
//   --turn  : implies --local; also one scripted OpenCode turn through the gateway (needs the fake-provider overlay; local only)
//
// KOINOS_SMOKE_COMPOSE overrides the compose files (comma separated).
import { execFileSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';

const turn = process.argv.includes('--turn');
// The default is the VM deploy gate (12 §9): the production compose file only. The local overlays
// (published port, local secrets, fake provider) are added by --local, and by --turn, which creates a workspace.
const local = turn || process.argv.includes('--local');
const files = (
  process.env.KOINOS_SMOKE_COMPOSE ??
  [
    'ops/compose.yaml',
    ...(local ? ['ops/compose.local.yaml'] : []),
    ...(turn ? ['ops/compose.fake-provider.yaml'] : []),
  ].join(',')
)
  .split(',')
  .flatMap((f) => ['-f', f]);
const compose = (...args) =>
  execFileSync('docker', ['compose', ...files, ...args], {
    encoding: 'utf8',
    env: { ...process.env, KOINOS_DOMAIN: process.env.KOINOS_DOMAIN ?? 'localhost' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
const base = process.env.KOINOS_SMOKE_URL ?? 'http://127.0.0.1:8080';
const probeUrl = process.env.KOINOS_SMOKE_PROBE_URL ?? 'http://127.0.0.1:4010/probe-log';
const origin = process.env.KOINOS_SMOKE_ORIGIN ?? 'http://localhost:8080';

const fail = (msg) => {
  console.error(`FAIL ${msg}`);
  process.exit(1);
};
const pass = (msg) => console.log(`PASS ${msg}`);

// 1. web is healthy, then the worker-side checks (they print their own PASS/FAIL lines).
const health = compose('ps', '--format', '{{.Service}} {{.Health}}');
if (!/^web healthy$/m.test(health)) fail('web is not healthy');
pass('web is healthy');
try {
  process.stdout.write(
    compose('run', '--rm', '--no-deps', 'worker', 'node', 'dist/smoke-egress.js'),
  );
} catch (err) {
  process.stdout.write(String(err.stdout ?? ''));
  fail('worker egress checks');
}

// 2. web reaches the internet (it is on the edge network).
try {
  compose(
    'exec',
    '-T',
    'web',
    'node',
    '-e',
    "fetch('https://example.com',{signal:AbortSignal.timeout(8000)}).then(r=>process.exit(r.ok?0:1),()=>process.exit(1))",
  );
  pass('web reaches https://example.com');
} catch {
  fail('web cannot reach https://example.com');
}

if (!turn) process.exit(0);

// 3. --turn: a scripted OpenCode turn through the gateway and the bridge (G7 re-run in the locked container).
const api = async (method, path, { body, cookie } = {}) => {
  const res = await fetch(`${base}/api/v1${path}`, {
    method,
    headers: {
      'content-type': 'application/json',
      origin,
      'x-koinos-csrf': '1',
      ...(cookie ? { cookie } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const json = await res.json().catch(() => ({}));
  return {
    status: res.status,
    json,
    cookie: res.headers
      .getSetCookie()
      .map((c) => c.split(';')[0])
      .join('; '),
  };
};
// uuid v7: 48-bit ms timestamp, version 7, variant 10.
const uuid7 = () => {
  const b = randomBytes(16);
  b.writeUIntBE(Date.now(), 0, 6);
  b[6] = (b[6] & 0x0f) | 0x70;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = b.toString('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
};
const run = Date.now().toString(36);
const email = `smoke-${run}@example.test`;
const password = `smoke-${randomUUID()}`;
const lastLine = (s) => s.trim().split('\n').at(-1).trim();
const cli = (...args) =>
  lastLine(compose('run', '--rm', '--no-deps', 'web', 'node', 'dist/cli/main.js', ...args));

await fetch(probeUrl, { method: 'DELETE' }).catch(() =>
  fail('fake provider probe log is unreachable (is the fake-provider overlay up?)'),
);
const workspace = cli('create-workspace', '--name', `Smoke ${run}`);
const link = cli('invite-admin', '--workspace', workspace, '--email', email);
const accepted = await api('POST', '/invitations/accept', {
  body: { token: link.split('#')[1], email, password, displayName: 'Smoke Admin' },
});
if (accepted.status >= 300) fail(`invitation accept answered ${accepted.status}`);
const cookie = accepted.cookie;
const session = await api('GET', '/auth/session', { cookie });
const home = session.json.homeRoomId;
if (!home) fail('no Home room in the session');
pass('workspace, admin and Home created');

const started = Date.now();
const posted = await api('POST', `/rooms/${home}/messages`, {
  cookie,
  body: { commandKey: uuid7(), body: 'Smoke turn: please answer.', addressedIds: [] },
});
if (posted.status !== 201)
  fail(`posting to Home answered ${posted.status} ${JSON.stringify(posted.json).slice(0, 300)}`);
if (!posted.json.replyRequests?.length) fail('R1 did not activate the personal agent');
pass('a Home post activated the personal agent (R1)');

let answer;
for (let i = 0; i < 60 && !answer; i++) {
  await new Promise((r) => setTimeout(r, 2000));
  const msgs = await api('GET', `/rooms/${home}/messages?limit=20`, { cookie });
  answer = (msgs.json.items ?? msgs.json).find?.((m) => m.author?.kind === 'agent');
}
const seconds = ((Date.now() - started) / 1000).toFixed(1);
if (!answer) fail('no agent answer within 120 s');
pass(
  `the agent answered through get and reply (cold turn ${seconds} s, observation only; G7 saw about 7 s)`,
);

const log = await (await fetch(probeUrl)).json();
const must = (ok, msg) => (ok ? pass(msg) : fail(msg));
must(
  log.length >= 3 && log.every((e) => e.authorized),
  'OpenCode drove the model through the gateway (provider calls authorized)',
);
must(
  log.flatMap((e) => e.toolNames).every((n) => n === 'execute'),
  `the tool list holds Code Mode only (${[...new Set(log.flatMap((e) => e.toolNames))].join(',')})`,
);
const result = (i) => log.find((e) => e.step === i && e.lastToolResult)?.lastToolResult ?? '';
const probe = result(1);
must(
  probe.includes('\\"fetch\\":\\"blocked\\"') || probe.includes('"fetch":"blocked"'),
  'Code Mode fetch is blocked',
);
must(
  !/\\?"process\\?":\\?"object/.test(probe),
  'no process or environment is visible to Code Mode',
);
must(!/"?isError"?:\s*true/.test(result(2)) && result(2) !== '', 'the bridge served get(context)');
console.log(`INFO start-race retries seen: ${log.filter((e) => e.startRace).length}`);
console.log('INFO the probe results are in the fake provider log; none is a secret');
