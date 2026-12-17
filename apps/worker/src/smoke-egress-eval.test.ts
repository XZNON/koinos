import { describe, expect, it } from 'vitest';
import {
  evaluateBlocked,
  evaluateProbeEnv,
  evaluateProcRead,
  evaluateReachable,
  evaluateServerAccess,
} from './smoke-egress-eval.js';
import { RUN_ENV_KEYS } from './supervisor/env.js';

describe('smoke:egress evaluator (unit)', () => {
  it('INV-27 a timeout or a connection error counts as blocked', () => {
    expect(evaluateBlocked('example.com', { kind: 'error', reason: 'timeout' })).toBeNull();
    expect(evaluateBlocked('1.1.1.1', { kind: 'error', reason: 'ECONNREFUSED' })).toBeNull();
  });

  it('INV-27 any HTTP status from an outside host fails the smoke', () => {
    for (const status of [200, 301, 403, 502]) {
      expect(evaluateBlocked('example.com', { kind: 'status', status })).toMatch(/no egress/);
    }
  });

  it('the internal health endpoint must answer exactly 200', () => {
    expect(evaluateReachable('web', { kind: 'status', status: 200 })).toBeNull();
    expect(evaluateReachable('web', { kind: 'status', status: 503 })).toMatch(/503/);
    expect(evaluateReachable('web', { kind: 'error', reason: 'timeout' })).toMatch(/unreachable/);
  });

  it('INV-27 EACCES passes and readable content fails', () => {
    expect(evaluateProcRead({ path: '/proc/1/environ', result: 'EACCES' })).toBeNull();
    expect(evaluateProcRead({ path: '/proc/1/environ', result: 'read' })).toMatch(/readable/);
    expect(evaluateProcRead({ path: '/proc/1/environ', result: 'ENOENT' })).toMatch(/ENOENT/);
  });

  it('INV-27 the probe environment must be exactly the allowlist', () => {
    const base = RUN_ENV_KEYS.filter((k) => !k.includes('PASSWORD'));
    expect(evaluateProbeEnv([...base].reverse())).toBeNull();
    expect(evaluateProbeEnv([...base, 'DATABASE_URL'])).toMatch(/differ/);
    expect(evaluateProbeEnv(base.slice(1))).toMatch(/differ/);
  });

  it('INV-27 a role adds only its own password variable to the expected environment', () => {
    const base = RUN_ENV_KEYS.filter((k) => !k.includes('PASSWORD'));
    expect(evaluateProbeEnv(base)).toBeNull();
    expect(evaluateProbeEnv([...base, 'OPENCODE_SERVER_PASSWORD'], 'server')).toBeNull();
    expect(evaluateProbeEnv([...base, 'OPENCODE_PASSWORD'], 'client')).toBeNull();
    expect(evaluateProbeEnv([...base, 'OPENCODE_PASSWORD'], 'server')).toMatch(/differ/);
    expect(evaluateProbeEnv([...base, 'OPENCODE_PASSWORD'])).toMatch(/differ/);
    expect(evaluateProbeEnv([...base, 'OPENCODE_SERVER_PASSWORD'])).toMatch(/differ/);
  });

  it('INV-27 only a 401 counts as a refused server', () => {
    expect(evaluateServerAccess('no password', { kind: 'status', status: 401 })).toBeNull();
    expect(evaluateServerAccess('no password', { kind: 'status', status: 200 })).toMatch(/200/);
    expect(evaluateServerAccess('no password', { kind: 'error', reason: 'ECONNREFUSED' })).toMatch(
      /not reachable/,
    );
  });
});
