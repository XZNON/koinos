import type { MessageDto } from '@koinos/contracts';
import { describe, expect, it } from 'vitest';
import { answerLabel, arrivalLine, attachAnswers, QUOTE_MAX, quoteOf } from './attach.js';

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

describe('quoteOf', () => {
  it('keeps a short question as it is', () => {
    expect(quoteOf('Is it open?')).toBe('Is it open?');
  });

  it('folds a multi-line question into one line', () => {
    expect(quoteOf('first line\n\n  second   line\tthird')).toBe('first line second line third');
  });

  it('cuts a long question at about 80 characters with an ellipsis', () => {
    const q = quoteOf('word '.repeat(60));
    expect(q.length).toBeLessThanOrEqual(QUOTE_MAX + 1);
    expect(q.endsWith('…')).toBe(true);
    expect(q).not.toMatch(/\s…$/);
  });
});

describe('arrival lines', () => {
  const named = (
    id: string,
    seq: number,
    kind: 'person' | 'agent',
    name: string,
    replyTo: string | null = null,
  ) =>
    ({
      ...msg(id, seq, kind, replyTo),
      author: { ...principal(kind), displayName: name },
    }) as MessageDto;

  it('shows one where the answer arrived when a message came in between', () => {
    const groups = attachAnswers([
      named('q1', 1, 'person', 'Asha'),
      named('q2', 2, 'person', 'Ben'),
      named('r1', 3, 'agent', 'Koi', 'q1'),
    ]);
    expect(groups[0]?.arrivals).toEqual([]);
    expect(groups[1]?.arrivals.map((a) => a.answer.id)).toEqual(['r1']);
    expect(arrivalLine(groups[1]!.arrivals[0]!)).toBe('Koi answered Asha: "q1"');
  });

  it('shows none when the answer follows its question directly', () => {
    const groups = attachAnswers([
      named('q1', 1, 'person', 'Asha'),
      named('r1', 2, 'agent', 'Koi', 'q1'),
      named('q2', 3, 'person', 'Ben'),
    ]);
    expect(groups.flatMap((g) => g.arrivals)).toEqual([]);
  });

  it('does not count an answer attached under another question as a message in between', () => {
    const groups = attachAnswers([
      named('q0', 1, 'person', 'Asha'),
      named('q1', 2, 'person', 'Ben'),
      named('r0', 3, 'agent', 'Koi', 'q0'),
      named('r1', 4, 'agent', 'Koi', 'q1'),
    ]);
    expect(groups.map((g) => g.arrivals.map((a) => a.answer.id))).toEqual([[], ['r0']]);
  });
});
