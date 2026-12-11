import { describe, expect, it } from 'vitest';
import { planHelper } from './helpers.js';

describe('planHelper (INV-07, INV-31)', () => {
  const base = { requested: undefined, callerGrant: null, callerRoute: null };

  it('work takes the worker template, verify the reviewer template', () => {
    expect(planHelper({ ...base, kind: 'work' })).toMatchObject({
      templateKey: 'worker',
      accepts: ['work'],
    });
    const verify = planHelper({ ...base, kind: 'verify' });
    expect(verify).toMatchObject({ templateKey: 'reviewer', accepts: ['verify'] });
    expect(verify.toolGrant).not.toContain('save_draft');
  });

  it('the grant is requested ∩ caller ∩ template, plus the structural tools', () => {
    const plan = planHelper({
      kind: 'work',
      requested: ['get', 'save_draft', 'delegate'],
      callerGrant: ['get', 'delegate', 'reply'],
      callerRoute: null,
    });
    expect([...plan.toolGrant].sort()).toEqual(['checkpoint', 'get', 'report', 'request_input']);
  });

  it('the route is the caller run route, else the template default', () => {
    expect(planHelper({ ...base, kind: 'work', callerRoute: 'turns.x' }).modelRoute).toBe(
      'turns.x',
    );
    expect(planHelper({ ...base, kind: 'work' }).modelRoute).toBe('turns.default');
  });

  it('an ask task cannot use a helper', () => {
    expect(() => planHelper({ ...base, kind: 'ask' })).toThrow();
  });
});
