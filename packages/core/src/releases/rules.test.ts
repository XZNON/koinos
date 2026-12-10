import { PublicationState } from '@koinos/contracts';
import { describe, expect, it } from 'vitest';
import { nextPublicationState, releaseVerdict, type PublicationEvent } from './rules.js';

const EVENTS: PublicationEvent[] = ['release', 'reject', 'withdraw', 'source_updated', 'supersede'];

describe('05 Publication transitions', () => {
  it('every allowed row, and every other (state, event) pair is a conflict', () => {
    const allowed: [string, PublicationEvent, string][] = [
      ['pending', 'release', 'released'],
      ['pending', 'reject', 'rejected'],
      ['released', 'source_updated', 'source_updated'],
      ['source_updated', 'supersede', 'superseded'],
      ['released', 'withdraw', 'withdrawn'],
      ['source_updated', 'withdraw', 'withdrawn'],
    ];
    for (const state of PublicationState.options) {
      for (const event of EVENTS) {
        const row = allowed.find(([f, e]) => f === state && e === event);
        expect(nextPublicationState(state, event)).toBe(row ? row[2] : null);
      }
    }
  });

  it('withdraw from pending is a conflict', () => {
    expect(nextPublicationState('pending', 'withdraw')).toBeNull();
  });
});

describe('releaseVerdict', () => {
  const base = {
    state: 'pending' as const,
    isOwner: true,
    pendingBody: 'The answer.',
    submittedBody: 'The answer.',
    sourceChanged: false,
  };

  it('releases the exact body of a pending answer by the disclosure owner', () => {
    expect(releaseVerdict(base)).toBe('ok');
  });

  it('a non-owner is forbidden before anything else', () => {
    expect(releaseVerdict({ ...base, isOwner: false, submittedBody: 'x' })).toBe('forbidden');
  });

  it('a different body is refused, even by one character or whitespace', () => {
    expect(releaseVerdict({ ...base, submittedBody: 'The answer. ' })).toBe('body_mismatch');
    expect(releaseVerdict({ ...base, submittedBody: 'the answer.' })).toBe('body_mismatch');
  });

  it('only a pending answer is released', () => {
    for (const state of PublicationState.options.filter((s) => s !== 'pending')) {
      expect(releaseVerdict({ ...base, state })).toBe('not_pending');
    }
  });

  it('a superseded cited revision is source_updated, never posted (ruling 5)', () => {
    expect(releaseVerdict({ ...base, sourceChanged: true })).toBe('source_updated');
  });
});
