import { describe, expect, it } from 'vitest';
import {
  activeQuery,
  addressedIds,
  insertMention,
  mentionables,
  parseMentions,
  suggest,
  toggleSelection,
} from './mentions.js';

const person = (id: string, name: string, kind: 'person' | 'agent' = 'person') => ({
  id,
  kind,
  displayName: name,
  simulated: false,
  actsFor: null,
});
const agent = (id: string, name: string) => person(id, name, 'agent');
const member = (principal: ReturnType<typeof person>) => ({
  principal,
  access: 'direct' as const,
  roles: [],
  via: 'direct' as const,
});

const master = agent('m', 'Room master');
const room = {
  master,
  members: [
    member(person('p1', 'Asha')),
    member(agent('a1', 'Frontend')),
    member(agent('a2', 'Front End Pro')),
  ],
};
const cands = mentionables(room as never);

describe('mentionables', () => {
  it('holds only agents of the room and its master, once each', () => {
    expect(cands.map((c) => c.id).sort()).toEqual(['a1', 'a2', 'm']);
    const dup = mentionables({ master, members: [member(master)] } as never);
    expect(dup).toHaveLength(1);
  });
});

describe('parseMentions', () => {
  it('resolves @name to agents in the room only', () => {
    expect(parseMentions('hi @Room master, and @Asha and @Nobody', cands)).toEqual(['m']);
  });
  it('is case-insensitive, deduplicated and in first-mention order', () => {
    expect(parseMentions('@frontend then @ROOM MASTER then @Frontend', cands)).toEqual(['a1', 'm']);
  });
  it('prefers the longest name and respects word boundaries', () => {
    expect(parseMentions('@Front End Pro help', cands)).toEqual(['a2']);
    expect(parseMentions('@Frontendx', cands)).toEqual([]);
    expect(parseMentions('mail me@Frontend', cands)).toEqual([]);
  });
});

describe('picker helpers', () => {
  it('finds the query after an @ at the caret', () => {
    expect(activeQuery('hello @Fro', 10)).toBe('Fro');
    expect(activeQuery('hello', 5)).toBeNull();
    expect(activeQuery('a@b', 3)).toBeNull();
  });
  it('suggests by prefix and inserts the full name', () => {
    expect(suggest('fro', cands).map((c) => c.id)).toEqual(['a1', 'a2']);
    expect(insertMention('hi @Fro there', 7, 'Frontend')).toEqual({
      text: 'hi @Frontend  there',
      caret: 13,
    });
  });
  it('refuses a 4th selection', () => {
    expect(toggleSelection(['a', 'b', 'c'], 'd')).toEqual(['a', 'b', 'c']);
    expect(toggleSelection(['a', 'b', 'c'], 'b')).toEqual(['a', 'c']);
    expect(toggleSelection(['a'], 'b')).toEqual(['a', 'b']);
  });
  it('merges typed mentions and selections without duplicates', () => {
    expect(addressedIds('@Frontend', ['a1', 'm'], cands)).toEqual(['a1', 'm']);
  });
});
