import { z } from 'zod';
import { CommandKey, Uuid } from './common.js';
import { JudgmentOp, JudgmentState } from './states.js';

export { JudgmentOp, JudgmentState };

/** Op versions (08 §6). A change of an op's behaviour bumps its version, which makes a new digest. */
export const JUDGMENT_OP_VERSIONS = {
  conflict_warning: 1,
  decision_chip: 1,
} as const satisfies Record<JudgmentOp, number>;

/** The System One route of every judgment (08 §5); the gateway resolves it by configuration (D20). */
export const JUDGMENT_ROUTE = 'judgments.default';

/** DN-8: shown at P >= 0.95, at most 200 judgments per room per UTC day, a chip needs 20 characters. */
export const JUDGMENT_THRESHOLD = 0.95;
export const ROOM_DAILY_JUDGMENT_CAP = 200;
export const DECISION_CHIP_MIN_CHARS = 20;
/** At most this many subjects are re-checked when a decision revision is approved (ruling 3). */
export const JUDGMENT_RECHECK_CAP = 20;

export const JudgmentSubjectKind = z.enum(['message', 'artifact_revision', 'task']);
export type JudgmentSubjectKind = z.infer<typeof JudgmentSubjectKind>;

/** Payload of the `judgment.evaluate` job (08 §8). */
export const JudgmentEvaluatePayload = z.object({
  op: JudgmentOp,
  subjectKind: JudgmentSubjectKind,
  subjectId: Uuid,
});
export type JudgmentEvaluatePayload = z.infer<typeof JudgmentEvaluatePayload>;

/** Identifiers, a key, a revision number and a probability; never subject or decision text (#37 ruling 13). */
export const JudgmentRef = z.object({
  decisionId: Uuid,
  decisionRevisionId: Uuid,
  key: z.string(),
  revNo: z.number().int().positive(),
});
export type JudgmentRef = z.infer<typeof JudgmentRef>;

export const JudgmentDecidedPayload = z.object({
  judgmentId: Uuid,
  op: JudgmentOp,
  subjectKind: JudgmentSubjectKind,
  subjectId: Uuid,
  label: z.string(),
  p: z.number().min(0).max(1),
  refs: z.array(JudgmentRef),
});
export type JudgmentDecidedPayload = z.infer<typeof JudgmentDecidedPayload>;

export const JudgmentDismissedPayload = z.object({
  judgmentId: Uuid,
  subjectKind: JudgmentSubjectKind,
  subjectId: Uuid,
});
export type JudgmentDismissedPayload = z.infer<typeof JudgmentDismissedPayload>;

/** `POST /judgments/:id/dismiss`. */
export const DismissJudgmentBody = z.object({ commandKey: CommandKey });
export type DismissJudgmentBody = z.infer<typeof DismissJudgmentBody>;
