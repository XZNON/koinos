import { describe, expect, it } from 'vitest';
import { PATTERNS, SLOTS, baseIdentity, resolveRoom, lookup } from './assign.js';

const id = (n: number) => `0190${String(n).padStart(4, '0')}-0000-7000-8000-000000000000`;
const people = (n: number, from = 0) =>
  Array.from({ length: n }, (_, i) => ({ id: id(from + i), kind: 'user' as const }));
const agents = (n: number, from = 0) =>
  Array.from({ length: n }, (_, i) => ({ id: id(5000 + from + i), kind: 'agent' as const }));

describe('baseIdentity', () => {
  it('is stable and within range', () => {
    const a = baseIdentity(id(1), 'user');
    expect(baseIdentity(id(1), 'user')).toEqual(a);
    expect(a.slot).toBeGreaterThanOrEqual(0);
    expect(a.slot).toBeLessThan(SLOTS);
    const g = baseIdentity(id(1), 'agent');
    expect(g.pattern).toBeGreaterThanOrEqual(0);
    expect(g.pattern).toBeLessThan(PATTERNS);
  });
});

describe('resolveRoom', () => {
  it('gives the same result whatever the input order', () => {
    const list = [...people(8), ...agents(5)];
    const forward = resolveRoom(list);
    const backward = resolveRoom([...list].reverse());
    expect([...backward]).toEqual([...forward]);
    for (const m of list) expect(backward.get(m.id)).toEqual(forward.get(m.id));
  });

  it.each([2, 5, 10])('no two of %i people share a colour', (n) => {
    const map = resolveRoom(people(n));
    expect(new Set([...map.values()].map((v) => v.slot)).size).toBe(n);
  });

  it.each([2, 5, 10])('no two of %i agents share hue', (n) => {
    const map = resolveRoom(agents(n));
    expect(new Set([...map.values()].map((v) => v.slot)).size).toBe(n);
  });

  it('never repeats a hue and pattern pair among up to forty agents', () => {
    const map = resolveRoom(agents(40));
    expect(new Set([...map.values()].map((v) => `${v.slot}/${v.pattern}`)).size).toBe(40);
  });

  it('keeps working past ten people', () => {
    const map = resolveRoom(people(14));
    expect(map.size).toBe(14);
    for (const v of map.values()) expect(v.slot).toBeLessThan(SLOTS);
  });

  it('resolves people and agents independently', () => {
    const alone = resolveRoom(people(6));
    const mixed = resolveRoom([...people(6), ...agents(9)]);
    for (const p of people(6)) expect(mixed.get(p.id)).toEqual(alone.get(p.id));
    const agentsAlone = resolveRoom(agents(9));
    for (const a of agents(9)) expect(mixed.get(a.id)).toEqual(agentsAlone.get(a.id));
  });

  it('treats external agents like agents', () => {
    const map = resolveRoom([
      { id: id(1), kind: 'agent' },
      { id: id(2), kind: 'external_agent' },
    ]);
    expect(map.get(id(1))?.slot).not.toBe(map.get(id(2))?.slot);
  });

  it('never changes an existing colour when someone with a later id joins', () => {
    for (let trial = 0; trial < 20; trial += 1) {
      const before = [...people(9, trial * 20), ...agents(7, trial * 20)];
      const joiner = [
        { id: id(trial * 20 + 9 + 1000), kind: 'user' as const },
        { id: id(5000 + trial * 20 + 7 + 1000), kind: 'agent' as const },
      ];
      const a = resolveRoom(before);
      const b = resolveRoom([...before, ...joiner]);
      for (const m of before) expect(b.get(m.id)).toEqual(a.get(m.id));
    }
  });
});

describe('lookup', () => {
  it('uses the base slot outside a room and for a departed author', () => {
    const map = resolveRoom(people(3));
    expect(lookup(undefined, id(99), 'user')).toEqual(baseIdentity(id(99), 'user'));
    expect(lookup(map, id(99), 'user')).toEqual(baseIdentity(id(99), 'user'));
    expect(lookup(map, id(1), 'user')).toEqual(map.get(id(1)));
  });
});
