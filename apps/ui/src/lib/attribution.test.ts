import type { PrincipalRef } from '@koinos/contracts';
import { describe, expect, it } from 'vitest';
import { attribute, byClause } from './attribution.js';

const base: PrincipalRef = {
  id: '00000000-0000-4000-8000-000000000001',
  kind: 'user',
  displayName: 'Asha',
  simulated: false,
  actsFor: null,
};

describe('attribute', () => {
  it('names people plainly and system as Koinos', () => {
    expect(attribute(base)).toEqual({ name: 'Asha', labels: [] });
    expect(attribute({ ...base, kind: 'system', displayName: 'system' }).name).toBe('Koinos');
  });
  it('S16 names a helper with its creator, and retired after its task ends', () => {
    const helper = { by: { id: base.id, displayName: 'Asha' }, retired: false };
    const p: PrincipalRef = { ...base, kind: 'agent', displayName: 'Form checker', helper };
    expect(attribute(p)).toEqual({ name: 'Form checker · helper by Asha', labels: ['Agent'] });
    expect(attribute({ ...p, helper: { ...helper, retired: true } }).name).toBe(
      'Form checker · helper by Asha · retired',
    );
  });
  it('labels agents, personal agents, external agents and personas', () => {
    expect(attribute({ ...base, kind: 'agent', displayName: 'Scribe' })).toEqual({
      name: 'Scribe',
      labels: ['Agent'],
    });
    const owner = { id: base.id, displayName: 'Asha' };
    expect(attribute({ ...base, kind: 'agent', displayName: 'x', actsFor: owner }).name).toBe(
      "Asha's agent",
    );
    expect(
      attribute({ ...base, kind: 'external_agent', displayName: 'Claude', actsFor: owner }),
    ).toEqual({ name: 'Claude for Asha', labels: ['External'] });
    expect(attribute({ ...base, simulated: true }).labels).toEqual(['Simulated']);
  });
});

describe('byClause', () => {
  it('is empty when the actor is the real principal', () => {
    expect(byClause('a', 'a', new Map())).toBe('');
  });
  it('names the real person, or falls back without inventing a name', () => {
    expect(byClause('p', 'a', new Map([['a', 'Asha']]))).toBe(' · by Asha');
    expect(byClause('p', 'zz', new Map())).toBe(' · by another person');
  });
});
