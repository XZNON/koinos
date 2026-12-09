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
});
