import { describe, expect, it } from 'vitest';
import { canonicalJson, fingerprint } from './canonical-json.js';

describe('canonical JSON', () => {
  it('key order does not change the fingerprint', () => {
    const a = fingerprint({
      routeId: 'r',
      params: { id: '1', x: 2 },
      body: { a: 1, b: { c: 1, d: 2 } },
    });
    const b = fingerprint({
      routeId: 'r',
      params: { x: 2, id: '1' },
      body: { b: { d: 2, c: 1 }, a: 1 },
    });
    expect(a.equals(b)).toBe(true);
  });

  it('commandKey is excluded from the fingerprint', () => {
    const a = fingerprint({ routeId: 'r', body: { body: 'hi', commandKey: 'k1' } });
    const b = fingerprint({ routeId: 'r', body: { body: 'hi', commandKey: 'k2' } });
    expect(a.equals(b)).toBe(true);
  });

  it('another route, param or body value changes the fingerprint', () => {
    const base = fingerprint({ routeId: 'r', params: { id: '1' }, body: { body: 'hi' } });
    expect(
      base.equals(fingerprint({ routeId: 's', params: { id: '1' }, body: { body: 'hi' } })),
    ).toBe(false);
    expect(
      base.equals(fingerprint({ routeId: 'r', params: { id: '2' }, body: { body: 'hi' } })),
    ).toBe(false);
    expect(
      base.equals(fingerprint({ routeId: 'r', params: { id: '1' }, body: { body: 'ho' } })),
    ).toBe(false);
  });

  it('drops undefined members and keeps array order', () => {
    expect(canonicalJson({ a: undefined, b: [2, 1] })).toBe('{"b":[2,1]}');
  });
});
