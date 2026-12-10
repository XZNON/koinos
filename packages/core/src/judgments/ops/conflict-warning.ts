import { JUDGMENT_OP_VERSIONS, JUDGMENT_ROUTE, JUDGMENT_THRESHOLD } from '@koinos/contracts';
import type { Candidate } from '../candidates.js';
import type { JudgmentOp, Verdict } from '../types.js';
import {
  GUARD_SENTENCE,
  MAX_DECISION_CHARS,
  MAX_SUBJECT_CHARS,
  wrapUntrusted,
} from '../untrusted.js';

export interface ConflictInput {
  text: string;
  candidates: Candidate[];
}

const OPTIONS = ['conflicts', 'consistent', 'unrelated'];

/** One question per candidate decision; shown for every candidate answered `conflicts` at P >= 0.95. */
export const conflictWarning: JudgmentOp<ConflictInput> = {
  op: 'conflict_warning',
  version: JUDGMENT_OP_VERSIONS.conflict_warning,
  route: JUDGMENT_ROUTE,
  threshold: JUDGMENT_THRESHOLD,
  questions: (input) =>
    input.candidates.map((c, i) => ({
      id: `c${i}`,
      prompt: [
        GUARD_SENTENCE,
        'Does the subject contradict the recorded decision?',
        wrapUntrusted('subject', input.text, MAX_SUBJECT_CHARS),
        wrapUntrusted('decision', c.value, MAX_DECISION_CHARS),
        'Answer conflicts (it contradicts the decision), consistent (it agrees) or unrelated.',
      ].join('\n\n'),
      options: OPTIONS,
    })),
  decide(input, answers): Verdict {
    const rows = input.candidates.map((c, i) => {
      const a = answers.find((x) => x.id === `c${i}`);
      const usable = a && a.label !== null && a.p !== null && OPTIONS.includes(a.label);
      return { c, id: `c${i}`, label: usable ? a.label : null, p: usable ? a.p : null };
    });
    const answered = rows.filter((r) => r.label !== null && r.p !== null);
    const summary = rows.map(({ id, label, p }) => ({ id, label, p }));
    if (answered.length === 0) {
      return {
        state: 'abstained',
        label: 'abstained',
        p: 0,
        shown: false,
        refs: [],
        answers: summary,
      };
    }
    const hits = answered.filter(
      (r) => r.label === 'conflicts' && (r.p ?? 0) >= JUDGMENT_THRESHOLD,
    );
    if (hits.length > 0) {
      return {
        state: 'decided',
        label: 'conflicts',
        p: Math.min(...hits.map((r) => r.p ?? 0)),
        shown: true,
        refs: hits.map((r) => r.c),
        answers: summary,
      };
    }
    return {
      state: 'decided',
      label: 'no_conflict',
      p: Math.max(...answered.map((r) => r.p ?? 0)),
      shown: false,
      refs: [],
      answers: summary,
    };
  },
};
