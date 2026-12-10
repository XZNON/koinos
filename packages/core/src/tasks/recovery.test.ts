import { RunError, CheckpointInput, CHECKPOINT_MAX_BYTES } from '@koinos/contracts';
import { describe, expect, it } from 'vitest';
import { nextUtc0005, wallClockElapsedMs } from '../runs/wall-clock.js';
import { attemptEffectOf, recoveryDecision } from './recovery.js';

describe('INV-20 attemptEffectOf matches 05 Run outcomes', () => {
  it('maps every RunError value', () => {
    const expected: Record<string, string> = {
      no_result: 'fail',
      nonzero_exit: 'fail',
      start_timeout: 'fail',
      context_overflow: 'fail',
      wall_clock: 'fail',
      budget: 'fail',
      stream_error: 'fail',
      worker_restart: 'fail',
      provider_unavailable: 'retry_60s',
      spend_ceiling_reached: 'retry_next_day',
      superseded: 'none',
      kill_switch: 'none',
      installation_revoked: 'none',
    };
    expect(Object.keys(expected).sort()).toEqual([...RunError.options].sort());
    for (const e of RunError.options) expect(attemptEffectOf(e)).toBe(expected[e]);
  });
});

describe('INV-20 recoveryDecision', () => {
  it('restarts a first failure, escalates later ones, waits after a stop, blocks when unresolved', () => {
    expect(recoveryDecision(0, 'failed')).toBe('restart');
    expect(recoveryDecision(1, 'failed')).toBe('escalate');
    expect(recoveryDecision(0, 'stopped')).toBe('wait');
    expect(recoveryDecision(0, 'unresolved')).toBe('blocked');
  });
});

describe('wall clock', () => {
  const t0 = new Date('2026-12-10T10:00:00Z');
  const at = (s: number) => new Date(t0.getTime() + s * 1000);
  it('excludes paused_provider intervals', () => {
    const events = [
      { kind: 'run.paused_provider' as const, at: at(10) },
      { kind: 'run.running' as const, at: at(40) },
    ];
    expect(wallClockElapsedMs(t0, at(100), events)).toBe(70_000);
  });
  it('an open pause runs to now', () => {
    expect(wallClockElapsedMs(t0, at(100), [{ kind: 'run.paused_provider', at: at(60) }])).toBe(
      60_000,
    );
  });
  it('nextUtc0005 crosses the day boundary', () => {
    expect(nextUtc0005(new Date('2026-12-31T23:59:00Z')).toISOString()).toBe(
      '2027-01-01T00:05:00.000Z',
    );
    expect(nextUtc0005(new Date('2026-12-10T00:01:00Z')).toISOString()).toBe(
      '2026-12-11T00:05:00.000Z',
    );
  });
});

describe('CheckpointInput', () => {
  it('rejects more than 32 KB and unknown fields', () => {
    const big = { completed_steps: [], next_step: 'x', notes: 'n'.repeat(8_000) };
    expect(CheckpointInput.safeParse(big).success).toBe(true);
    const huge = {
      completed_steps: Array.from({ length: 50 }, () => 'y'.repeat(1_000)),
      next_step: 'x',
      open_questions: Array.from({ length: 50 }, () => 'z'.repeat(1_000)),
      notes: 'n'.repeat(8_000),
    };
    expect(Buffer.byteLength(JSON.stringify(huge))).toBeGreaterThan(CHECKPOINT_MAX_BYTES);
    expect(CheckpointInput.safeParse(huge).success).toBe(false);
    expect(CheckpointInput.safeParse({ ...big, extra: 1 }).success).toBe(false);
  });
});
