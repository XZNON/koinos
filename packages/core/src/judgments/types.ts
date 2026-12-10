import type {
  JudgmentOp as JudgmentOpName,
  SystemOneAnswer,
  SystemOneQuestion,
} from '@koinos/contracts';
import type { Candidate } from './candidates.js';

/** What an op concluded; code, not the model, applies the threshold (D20, Q-11). */
export interface Verdict {
  /** `abstained` when no answer was usable; never invented. */
  state: 'decided' | 'abstained';
  label: string;
  p: number;
  /** True at P >= threshold: only then an event and a notification exist (INV-11). */
  shown: boolean;
  refs: Candidate[];
  answers: { id: string; label: string | null; p: number | null }[];
}

/** 08 §6. */
export interface JudgmentOp<In> {
  op: JudgmentOpName;
  version: number;
  route: string;
  threshold: number;
  questions(input: In): SystemOneQuestion[];
  decide(input: In, answers: readonly SystemOneAnswer[]): Verdict;
}
