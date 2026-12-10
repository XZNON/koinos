import { describe, expect, it } from 'vitest';
import { parseEnv } from './env.js';

const valid = {
  DATABASE_URL: 'postgres://u:secret-pass@localhost/db',
  KOINOS_PUBLIC_URL: 'http://localhost:5173/',
  KOINOS_SERVICE_TOKEN: 'tok-value',
};

describe('parseEnv', () => {
  it('reads required values and defaults the cookie to Secure', () => {
    expect(parseEnv(valid)).toMatchObject({
      publicOrigin: 'http://localhost:5173',
      cookieSecure: true,
      port: 3000,
    });
  });

  it('KOINOS_DEMO_MODE_ALLOWED defaults to false and reads true', () => {
    expect(parseEnv(valid).demoModeAllowed).toBe(false);
    expect(parseEnv({ ...valid, KOINOS_DEMO_MODE_ALLOWED: 'true' }).demoModeAllowed).toBe(true);
  });

  it('KOINOS_TRUST_PROXY_HOPS defaults to 0, reads a count and rejects a bad value by name', () => {
    expect(parseEnv(valid).trustProxyHops).toBe(0);
    expect(parseEnv({ ...valid, KOINOS_TRUST_PROXY_HOPS: '2' }).trustProxyHops).toBe(2);
    expect(() => parseEnv({ ...valid, KOINOS_TRUST_PROXY_HOPS: '-1' })).toThrow(
      /KOINOS_TRUST_PROXY_HOPS/,
    );
  });

  it('KOINOS_COOKIE_SECURE=false turns Secure off', () => {
    expect(parseEnv({ ...valid, KOINOS_COOKIE_SECURE: 'false' }).cookieSecure).toBe(false);
  });

  it('a missing KOINOS_PUBLIC_URL fails boot naming the variable and printing no value', () => {
    const rest: Partial<typeof valid> = { ...valid };
    delete rest.KOINOS_PUBLIC_URL;
    let message = '';
    try {
      parseEnv(rest);
    } catch (err) {
      message = (err as Error).message;
    }
    expect(message).toContain('KOINOS_PUBLIC_URL');
    expect(message).not.toContain('secret-pass');
    expect(message).not.toContain('tok-value');
  });

  it('a malformed value fails naming the variable only', () => {
    let message = '';
    try {
      parseEnv({ ...valid, KOINOS_PUBLIC_URL: 'not a url' });
    } catch (err) {
      message = (err as Error).message;
    }
    expect(message).toContain('KOINOS_PUBLIC_URL');
    expect(message).not.toContain('not a url');
  });

  it('DN-12 defaults ws 5, global 25, run 0.50 USD, kill switch off', () => {
    expect(parseEnv(valid)).toMatchObject({
      workspaceCeilingMicrousd: 5_000_000,
      globalCeilingMicrousd: 25_000_000,
      runBudgetMicrousd: 500_000,
      killSwitch: false,
    });
  });

  it('reads the ceilings as exact USD and the kill switch as true or false only', () => {
    const e = parseEnv({
      ...valid,
      KOINOS_WORKSPACE_DAILY_CEILING_USD: '0.01',
      KOINOS_KILL_SWITCH: 'true',
    });
    expect(e.workspaceCeilingMicrousd).toBe(10_000);
    expect(e.killSwitch).toBe(true);
    expect(() => parseEnv({ ...valid, KOINOS_KILL_SWITCH: 'yes' })).toThrow(/KOINOS_KILL_SWITCH/);
    expect(() => parseEnv({ ...valid, KOINOS_RUN_BUDGET_USD: '-1' })).toThrow(
      /KOINOS_RUN_BUDGET_USD/,
    );
  });
});
