import type { ProvenanceSourceDto } from '@koinos/contracts';
import { describe, expect, it } from 'vitest';
import { deniedLine, hiddenLine, sourceLine } from './why-lines.js';

const src = (over: Partial<ProvenanceSourceDto>): ProvenanceSourceDto => ({
  kind: 'message',
  id: 'x',
  revision: 0,
  reason: 'recent',
  sourceRoomName: null,
  title: null,
  ...over,
});

describe('why lines', () => {
  it('labels a publication by its source room', () => {
    expect(
      sourceLine(src({ kind: 'publication', reason: 'publications', sourceRoomName: 'Backend' })),
    ).toBe('released answer from Backend · publications');
  });
  it('names a task by its title', () => {
    expect(sourceLine(src({ kind: 'task', title: 'Plan the launch', reason: 'room-tasks' }))).toBe(
      'task · Plan the launch · room-tasks',
    );
  });

  it('names a draft by its title and revision', () => {
    expect(
      sourceLine(
        src({ kind: 'artifact', title: 'Payment retry plan', revision: 2, reason: 'room-drafts' }),
      ),
    ).toBe('draft · Payment retry plan · revision 2 · room-drafts');
  });

  it('keeps the plain line for other kinds', () => {
    expect(sourceLine(src({ kind: 'decision_revision', revision: 2, reason: 'decisions' }))).toBe(
      'decision revision · revision 2 · decisions',
    );
  });
  it('counts sources not shown, and requests that could not be read, without naming them', () => {
    expect(hiddenLine(0)).toBeNull();
    expect(hiddenLine(1)).toBe('1 source not shown');
    expect(hiddenLine(3)).toBe('3 sources not shown');
    expect(deniedLine(0)).toBeNull();
    expect(deniedLine(1)).toBe('1 request could not be read here');
    expect(deniedLine(2)).toBe('2 requests could not be read here');
  });
});
