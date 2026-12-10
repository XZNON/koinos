import { describe, expect, it } from 'vitest';
import {
  evaluateBlocked,
  evaluateProbeEnv,
  evaluateProcRead,
  evaluateReachable,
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
    expect(evaluateProbeEnv([...RUN_ENV_KEYS].reverse())).toBeNull();
    expect(evaluateProbeEnv([...RUN_ENV_KEYS, 'DATABASE_URL'])).toMatch(/differ/);
    expect(evaluateProbeEnv(RUN_ENV_KEYS.slice(1))).toMatch(/differ/);
  });
});
