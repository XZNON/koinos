import type { MessageDto } from '@koinos/contracts';
import { describe, expect, it } from 'vitest';
import { answerLabel, attachAnswers } from './attach.js';

const principal = (kind: 'person' | 'agent') => ({
  id: kind === 'agent' ? 'a' : 'p',
  kind,
  displayName: kind,
  simulated: false,
  actsFor: null,
});
const msg = (
  id: string,
  seq: number,
  kind: 'person' | 'agent',
  replyToId: string | null = null,
): MessageDto =>
  ({
    id,
    seq,
    author: principal(kind),
    replyToId,
    body: id,
    runId: null,
    addressedIds: [],
  }) as unknown as MessageDto;

describe('attachAnswers', () => {
  it('puts an agent answer under its question, however much is posted in between', () => {
    const groups = attachAnswers([
      msg('q1', 1, 'person'),
      msg('q2', 2, 'person'),
      msg('r1', 3, 'agent', 'q1'),
    ]);
    expect(groups.map((g) => g.message.id)).toEqual(['q1', 'q2']);
    expect(groups[0]?.answers.map((m) => m.id)).toEqual(['r1']);
    expect(groups[1]?.answers).toEqual([]);
  });

  it('keeps a person reply, and an agent message whose question is not loaded, in place', () => {
    const groups = attachAnswers([
      msg('q1', 1, 'person'),
      msg('p2', 2, 'person', 'q1'),
      msg('r9', 3, 'agent', 'missing'),
    ]);
    expect(groups.map((g) => g.message.id)).toEqual(['q1', 'p2', 'r9']);
  });
});

describe('answerLabel', () => {
  it('names the question author', () => {
    expect(answerLabel('Asha')).toBe('Answer to Asha');
  });
});
