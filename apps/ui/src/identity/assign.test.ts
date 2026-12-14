import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { HUES, PATTERNS, SLOTS, baseIdentity, lookup, resolveRoom } from './assign.js';

const id = (n: number) => `0190${String(n).padStart(4, '0')}-0000-7000-8000-000000000000`;
const person = (n: number) => ({ id: id(n), kind: 'user' as const });
const agent = (n: number) => ({ id: id(n), kind: 'agent' as const });
const range = (from: number, n: number) => Array.from({ length: n }, (_, i) => from + i);
const people = (n: number, from = 0) => range(from, n).map(person);
const agents = (n: number, from = 5000) => range(from, n).map(agent);
const slots = (m: Map<string, { slot: number }>, who: { id: string }[]) =>
  who.map((w) => m.get(w.id)?.slot);

describe('hues', () => {
  it('match the tokens in styles.css', () => {
    const css = readFileSync(new URL('../styles.css', import.meta.url), 'utf8');
    const found = [...css.matchAll(/--color-id-(\d+): oklch\([\d.]+ [\d.]+ (\d+)\)/g)]
      .filter((m, i, all) => all.findIndex((o) => o[1] === m[1]) === i)
      .map((m) => Number(m[2]));
    expect(found).toEqual([...HUES]);
  });
});

describe('baseIdentity', () => {
  it('is stable and within range', () => {
    expect(baseIdentity(id(1), 'user')).toEqual(baseIdentity(id(1), 'user'));
    const g = baseIdentity(id(1), 'agent');
    expect(g.slot).toBeLessThan(SLOTS);
    expect(g.pattern).toBeLessThan(PATTERNS);
  });
});

describe('resolveRoom', () => {
  it('gives the same result whatever the input order', () => {
    const list = [...people(5), ...agents(4)];
    const forward = resolveRoom(list);
    const backward = resolveRoom([...list].reverse());
    for (const m of list) expect(backward.get(m.id)).toEqual(forward.get(m.id));
  });

  it.each([2, 5, 8])('gives %i people different hues', (n) => {
    expect(new Set(slots(resolveRoom(people(n)), people(n))).size).toBe(n);
  });

  it('gives people and agents together different hues while a hue is free', () => {
    const list = [...people(5), ...agents(3)];
    expect(new Set(slots(resolveRoom(list), list)).size).toBe(8);
    const reversed = [...agents(3, 0), ...people(5, 100)];
    expect(new Set(slots(resolveRoom(reversed), reversed)).size).toBe(8);
  });

  it('takes the free hue farthest from those taken when the base hue is taken', () => {
    const list = people(SLOTS);
    const map = resolveRoom(list);
    for (const m of list) {
      const base = baseIdentity(m.id, 'user').slot;
      const earlier = list.slice(0, list.indexOf(m)).map((e) => map.get(e.id)?.slot);
      if (!earlier.includes(base)) expect(map.get(m.id)?.slot).toBe(base);
    }
  });

  it('lets people reuse hues no other person has before sharing with a person', () => {
    const list = [...agents(5, 0), ...people(8, 100)];
    const map = resolveRoom(list);
    expect(new Set(slots(map, people(8, 100))).size).toBe(8);
  });

  it('lets agents reuse hues only as hue and pattern pairs', () => {
    const list = [...people(8), ...agents(12)];
    const map = resolveRoom(list);
    const pairs = agents(12).map((a) => `${map.get(a.id)?.slot}/${map.get(a.id)?.pattern}`);
    expect(new Set(pairs).size).toBe(12);
  });

  it('uses all four patterns before one repeats', () => {
    for (let n = 4; n <= 12; n += 4) {
      const map = resolveRoom(agents(n));
      const seen = agents(n).map((a) => map.get(a.id)?.pattern);
      for (let start = 0; start < n; start += 4) {
        expect(new Set(seen.slice(start, start + 4)).size).toBe(4);
      }
    }
    const some = resolveRoom(agents(3));
    expect(new Set(agents(3).map((a) => some.get(a.id)?.pattern)).size).toBe(3);
  });

  it('treats external agents like agents', () => {
    const map = resolveRoom([
      { id: id(1), kind: 'agent' },
      { id: id(2), kind: 'external_agent' },
    ]);
    expect(map.get(id(1))?.slot).not.toBe(map.get(id(2))?.slot);
    expect(map.get(id(1))?.pattern).not.toBe(map.get(id(2))?.pattern);
  });

  it('keeps working past eight people', () => {
    const map = resolveRoom(people(14));
    expect(map.size).toBe(14);
    for (const v of map.values()) expect(v.slot).toBeLessThan(SLOTS);
  });

  it('never changes an existing colour when someone with a later id joins', () => {
    for (let trial = 0; trial < 20; trial += 1) {
      const before = [...people(7, trial * 20), ...agents(6, 5000 + trial * 20)];
      const joiners = [person(9000 + trial), agent(9500 + trial)];
      const a = resolveRoom(before);
      const b = resolveRoom([...before, ...joiners]);
      for (const m of before) expect(b.get(m.id)).toEqual(a.get(m.id));
    }
  });
});

describe('lookup', () => {
  it('uses the base slot outside a room and for a departed author', () => {
    const map = resolveRoom(people(3));
    expect(lookup(undefined, id(99), 'user')).toEqual(baseIdentity(id(99), 'user'));
    expect(lookup(map, id(99), 'agent')).toEqual(baseIdentity(id(99), 'agent'));
    expect(lookup(map, id(1), 'user')).toEqual(map.get(id(1)));
  });
});
