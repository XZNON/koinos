import type { JudgmentRef, RoomRole } from '@koinos/contracts';

/** Every judgment string starts with "Advisory": it is a hint, never a state or a fact (10). */
export const CHIP_TEXT = 'Advisory · This may be a decision. Record it?';

export function advisoryLines(refs: readonly JudgmentRef[]): string[] {
  return refs.map((r) => `Advisory · May conflict with ${r.key} v${r.revNo}`);
}

/**
 * "Record?" is offered to the message's author and to members holding `decision_authority`
 * (the room's `myRoles` from the server). It only opens the dialog; the server still decides.
 */
export function canSeeRecordChip(v: {
  authorId: string;
  viewerId: string;
  roles: readonly RoomRole[];
}): boolean {
  if (v.viewerId === '') return false;
  return v.authorId === v.viewerId || v.roles.includes('decision_authority');
}
