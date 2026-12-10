import { JUDGMENT_OP_VERSIONS, JUDGMENT_ROUTE, JUDGMENT_THRESHOLD } from '@koinos/contracts';
import type { JudgmentOp, Verdict } from '../types.js';
import { GUARD_SENTENCE, MAX_SUBJECT_CHARS, wrapUntrusted } from '../untrusted.js';

export interface ChipInput {
  text: string;
}

const OPTIONS = ['decision', 'not_decision'];

/** One question about a person's message; "Record?" is offered at P(`decision`) >= 0.95. */
export const decisionChip: JudgmentOp<ChipInput> = {
  op: 'decision_chip',
  version: JUDGMENT_OP_VERSIONS.decision_chip,
  route: JUDGMENT_ROUTE,
  threshold: JUDGMENT_THRESHOLD,
  questions: (input) => [
    {
      id: 'chip',
      prompt: [
        GUARD_SENTENCE,
        'Does this message state a decision the team has made (a rule, a choice or a value to keep), as opposed to a question, idea or status?',
        wrapUntrusted('message', input.text, MAX_SUBJECT_CHARS),
        'Answer decision or not_decision.',
      ].join('\n\n'),
      options: OPTIONS,
    },
  ],
  decide(_input, answers): Verdict {
    const a = answers.find((x) => x.id === 'chip');
    if (!a || a.label === null || a.p === null || !OPTIONS.includes(a.label)) {
      return {
        state: 'abstained',
        label: 'abstained',
        p: 0,
        shown: false,
        refs: [],
        answers: answers.map(({ id, label, p }) => ({ id, label, p })),
      };
    }
    return {
      state: 'decided',
      label: a.label,
      p: a.p,
      shown: a.label === 'decision' && a.p >= JUDGMENT_THRESHOLD,
      refs: [],
      answers: [{ id: a.id, label: a.label, p: a.p }],
    };
  },
};
