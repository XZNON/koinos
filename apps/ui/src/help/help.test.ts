import { describe, expect, it } from 'vitest';
import { glossary } from './glossary.js';
import { topicBySlug, topics } from './content.js';
import { searchHelp } from './search.js';
import { createSafeStorage, type KeyValueStore } from './storage.js';
import { stepPath, tourIdle, tourReduce, tourSteps } from './tour-steps.js';

function fakeStore(): KeyValueStore & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => void data.set(k, v),
    removeItem: (k) => void data.delete(k),
  };
}

describe('safe storage', () => {
  it('reads and writes through the store', () => {
    const store = fakeStore();
    const s = createSafeStorage(() => store);
    s.set('k', '1');
    expect(store.data.get('k')).toBe('1');
    expect(s.get('k')).toBe('1');
    s.remove('k');
    expect(s.get('k')).toBeNull();
  });

  it('falls back to memory when opening the store throws', () => {
    const s = createSafeStorage(() => {
      throw new Error('blocked');
    });
    expect(s.get('k')).toBeNull();
    s.set('k', '1');
    expect(s.get('k')).toBe('1');
  });

  it('falls back to memory when a write throws, keeping the value', () => {
    const store = fakeStore();
    store.setItem = () => {
      throw new Error('quota');
    };
    const s = createSafeStorage(() => store);
    s.set('k', '1');
    expect(s.get('k')).toBe('1');
  });

  it('falls back when no store exists', () => {
    const s = createSafeStorage(() => undefined);
    s.set('k', 'v');
    expect(s.get('k')).toBe('v');
  });
});

describe('tour', () => {
  it('has 6 to 8 steps with unique ids and its own text', () => {
    expect(tourSteps.length).toBeGreaterThanOrEqual(6);
    expect(tourSteps.length).toBeLessThanOrEqual(8);
    expect(new Set(tourSteps.map((s) => s.id)).size).toBe(tourSteps.length);
    for (const step of tourSteps) {
      expect(step.title).not.toBe('');
      expect(step.text).not.toBe('');
    }
  });

  it('steps forward, back, and ends after the last step', () => {
    let state = tourReduce(tourIdle, 'start');
    expect(state).toEqual({ active: true, index: 0 });
    expect(tourReduce(state, 'previous').index).toBe(0);
    for (let i = 1; i < tourSteps.length; i += 1) {
      state = tourReduce(state, 'next');
      expect(state.index).toBe(i);
    }
    expect(tourReduce(state, 'next')).toEqual(tourIdle);
    expect(tourReduce(state, 'skip')).toEqual(tourIdle);
  });

  it('ignores next and previous while idle', () => {
    expect(tourReduce(tourIdle, 'next')).toEqual(tourIdle);
    expect(tourReduce(tourIdle, 'previous')).toEqual(tourIdle);
  });

  it('resolves a room step to the first room, or null when there is none', () => {
    const composer = tourSteps.find((s) => s.id === 'composer')!;
    const board = tourSteps.find((s) => s.id === 'task-board')!;
    expect(stepPath(composer, [{ id: 'r1' }, { id: 'r2' }])).toBe('/rooms/r1');
    expect(stepPath(board, [{ id: 'r1' }])).toBe('/rooms/r1?panel=tasks');
    expect(stepPath(composer, [])).toBeNull();
    expect(stepPath(tourSteps[0]!, [])).toBe('/home');
  });

  it('names the data-tour targets later slices must add', () => {
    expect(tourSteps.map((s) => s.target)).toEqual(
      expect.arrayContaining(['composer', 'room-tabs', 'task-board', 'send-card', 'inbox']),
    );
  });
});

describe('help content', () => {
  it('has unique topic slugs and guides with steps', () => {
    expect(new Set(topics.map((t) => t.slug)).size).toBe(topics.length);
    for (const topic of topics.filter((t) => t.group === 'guides')) {
      expect(topic.steps?.length).toBeGreaterThan(1);
    }
    expect(topicBySlug('overview')?.title).toBe('What Koinos is');
    expect(topicBySlug('nope')).toBeUndefined();
  });

  it('opens every topic and guide with one short plain sentence', () => {
    for (const topic of topics) {
      const first = topic.body[0] ?? '';
      expect(first.startsWith('In short: '), topic.slug).toBe(true);
      expect(first.length, topic.slug).toBeLessThan(240);
      expect(first.match(/\./g)?.length, topic.slug).toBe(1);
    }
  });

  it('explains agent roles, helpers and tools', () => {
    const roles = topicBySlug('agent-roles');
    expect(roles?.body.join(' ')).toContain('helper by <creator>');
    expect(roles?.body.join(' ')).toContain('Advanced');
  });

  it('explains the features merged since the first help text', () => {
    const text = (slug: string) => topicBySlug(slug)?.body.join(' ') ?? '';
    expect(text('activity')).toContain('Activity');
    expect(text('agent-spaces')).toContain('Agents can create spaces');
    expect(text('agent-spaces')).toContain('Set up by');
    expect(text('workspace-layout')).toContain('Focus on chat');
    expect(text('workspace-layout')).toContain('Show panels');
    expect(topicBySlug('sign-in')?.body.join(' ')).toContain('Show password');
    const steps = (slug: string) => topicBySlug(slug)?.steps?.join(' ') ?? '';
    expect(steps('guide-approve-agent-spaces')).toContain('Approve');
    expect(steps('guide-agent-spaces-setting')).toContain('Allow');
  });

  it('finds the new topics and glossary terms by search', () => {
    expect(searchHelp('activity row').topics.map((t) => t.slug)).toContain('activity');
    expect(searchHelp('decline proposal').topics.map((t) => t.slug)).toContain('agent-spaces');
    expect(searchHelp('focus mode').topics.map((t) => t.slug)).toContain('workspace-layout');
    expect(searchHelp('space proposal').glossary.map((g) => g.term)).toContain('Space proposal');
    expect(searchHelp('activity').glossary.map((g) => g.term)).toContain('Activity row');
  });

  it('keeps the glossary names of the spec', () => {
    const terms = glossary.map((g) => g.term);
    expect(terms).toEqual(expect.arrayContaining(['Workspace', 'House', 'Room master', 'Fencing']));
    expect(glossary.length).toBeGreaterThan(70);
  });
});

describe('search', () => {
  it('matches every word in topics and glossary, case-insensitively', () => {
    const hits = searchHelp('LEASE expires');
    expect(hits.topics.map((t) => t.slug)).toContain('tasks');
    expect(searchHelp('fencing').glossary.map((g) => g.term)).toContain('Fencing');
  });

  it('returns everything for an empty query and nothing for gibberish', () => {
    const all = searchHelp('  ');
    expect(all.topics).toHaveLength(topics.length);
    expect(all.glossary).toHaveLength(glossary.length);
    const none = searchHelp('zzqqxx');
    expect(none.topics).toHaveLength(0);
    expect(none.glossary).toHaveLength(0);
  });
});
