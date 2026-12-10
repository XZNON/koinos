import type { JudgmentRef } from '@koinos/contracts';

/** Every judgment string starts with "Advisory": it is a hint, never a state or a fact (10). */
export const CHIP_TEXT = 'Advisory · This may be a decision. Record it?';

export function advisoryLines(refs: readonly JudgmentRef[]): string[] {
  return refs.map((r) => `Advisory · May conflict with ${r.key} v${r.revNo}`);
}
