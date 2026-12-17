import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildRunEnv, RUN_ENV_KEYS } from './env.js';

const SECRETS = {
  DATABASE_URL: 'postgres://u:pw@db/x',
  KOINOS_SERVICE_TOKEN: 'service-secret',
  KOINOS_FAKE_PROVIDER_KEY: 'provider-secret',
};
const saved: Record<string, string | undefined> = {};

beforeEach(() => {
  for (const [k, v] of Object.entries(SECRETS)) {
    saved[k] = process.env[k];
    process.env[k] = v;
  }
});
afterEach(() => {
  for (const k of Object.keys(SECRETS)) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

describe('buildRunEnv', () => {
  it('INV-27 env builder output has exactly the 08 §3 allowlist, with secrets set in process.env', () => {
    const env = buildRunEnv({
      token: 'kr_x',
      mcpUrl: 'http://web:3000/mcp',
      gatewayUrl: 'http://web:3000/gateway/v1',
      runDir: '/var/lib/koinos/runs/r1',
      configPath: '/var/lib/koinos/runs/r1/opencode.json',
    });
    expect(Object.keys(env).sort()).toEqual(
      [
        'KOINOS_RUN_TOKEN',
        'KOINOS_MCP_URL',
        'KOINOS_GATEWAY_URL',
        'OPENCODE_CONFIG',
        'HOME',
        'XDG_CONFIG_HOME',
        'XDG_DATA_HOME',
        'XDG_CACHE_HOME',
        'XDG_STATE_HOME',
        'PATH',
      ].sort(),
    );
    // Without a server password the env is the base allowlist; the two password names are the only additions.
    expect([...RUN_ENV_KEYS].sort()).toEqual(
      [...Object.keys(env), 'OPENCODE_SERVER_PASSWORD', 'OPENCODE_PASSWORD'].sort(),
    );
    const dump = JSON.stringify(env);
    for (const secret of Object.values(SECRETS)) expect(dump).not.toContain(secret);
    expect(env.HOME).toBe('/var/lib/koinos/runs/r1/home');
    expect(env.XDG_CACHE_HOME.startsWith(env.HOME)).toBe(true);
  });

  it('INV-27 KOINOS_SERVICE_TOKEN is never in the OpenCode child environment', () => {
    const env = buildRunEnv({
      token: 'kr_x',
      mcpUrl: 'http://web:3000/mcp',
      gatewayUrl: 'http://web:3000/gateway/v1',
      runDir: '/var/lib/koinos/runs/r1',
      configPath: '/var/lib/koinos/runs/r1/opencode.json',
    });
    expect(Object.keys(env)).not.toContain('KOINOS_SERVICE_TOKEN');
    expect(JSON.stringify(env)).not.toContain(SECRETS.KOINOS_SERVICE_TOKEN);
  });

  it('INV-27 the server password reaches only the server and the client password only the client, and both stay inside the allowlist', () => {
    const base = {
      token: 'kr_x',
      mcpUrl: 'http://web:3000/mcp',
      gatewayUrl: 'http://web:3000/gateway/v1',
      runDir: '/var/lib/koinos/runs/r1',
      configPath: '/var/lib/koinos/runs/r1/opencode.json',
    };
    const server = buildRunEnv({ ...base, password: { role: 'server', value: 'pw-secret' } });
    const client = buildRunEnv({ ...base, password: { role: 'client', value: 'pw-secret' } });
    expect(server.OPENCODE_SERVER_PASSWORD).toBe('pw-secret');
    expect(Object.keys(server)).not.toContain('OPENCODE_PASSWORD');
    expect(client.OPENCODE_PASSWORD).toBe('pw-secret');
    expect(Object.keys(client)).not.toContain('OPENCODE_SERVER_PASSWORD');
    for (const env of [server, client]) {
      for (const key of Object.keys(env)) expect(RUN_ENV_KEYS as readonly string[]).toContain(key);
    }
  });
});
