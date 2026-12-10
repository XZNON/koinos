import type { HoldKind, RoomRole } from '@koinos/contracts';

export type ClearMode = 'mark_ready' | 'backup_clear' | 'stale_override';

export type ClearVerdict = 'ok' | 'forbidden' | 'conflict' | 'reason_required';

export interface ClearFacts {
  kind: HoldKind;
  active: boolean;
  actionProposed: boolean;
  mode: ClearMode;
  roles: readonly RoomRole[];
  /** The clearer placed this hold. */
  isPlacer: boolean;
  reason: string;
}

/** A blank or whitespace-only reason is empty (D14). */
export const hasReason = (reason: string): boolean => reason.trim().length > 0;

/**
 * The D14 clear matrix (INV-14): an editorial hold is cleared by its placer who still holds
 * `editor` (`mark_ready`) or by a `backup_reviewer` with a reason; a stale hold by `override_stale`
 * with a reason. A clearance hold is never cleared here (S10). Wrong kind, an inactive hold or a
 * claimed action is a conflict.
 */
export function clearVerdict(f: ClearFacts): ClearVerdict {
  const wanted: HoldKind = f.mode === 'stale_override' ? 'stale' : 'editorial';
  const allowed =
    f.mode === 'mark_ready'
      ? f.isPlacer && f.roles.includes('editor')
      : f.mode === 'backup_clear'
        ? f.roles.includes('backup_reviewer')
        : f.roles.includes('override_stale');
  if (!allowed) return 'forbidden';
  if (f.kind !== wanted || !f.active || !f.actionProposed) return 'conflict';
  if (f.mode !== 'mark_ready' && !hasReason(f.reason)) return 'reason_required';
  return 'ok';
}
