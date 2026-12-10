import type { DecisionRevisionStatus } from '@koinos/contracts';
import { KoinosError } from '../errors.js';

/** Only a `proposed` revision moves; every other status is terminal for approve, reject, withdraw. */
export function assertProposed(status: DecisionRevisionStatus): void {
  if (status !== 'proposed') {
    throw new KoinosError('conflict', `This revision is already ${status}`);
  }
}

/** What a person may do with a revision (06 Decisions): the one rule the commands and the DTO share. */
export function mayDecide(
  kind: 'approve' | 'reject' | 'withdraw',
  who: { authority: boolean; own: boolean },
): boolean {
  return who.authority || (kind === 'withdraw' && who.own);
}

/**
 * Approval guard (INV-25, orchestrator ruling 1): the decider saw the current head
 * (`head_moved` otherwise), and the revision was proposed on that same head (`conflict`
 * otherwise), so a proposal made on v1 can never silently replace a v2 approved since.
 */
export function assertApprovable(input: {
  expectedHeadRevNo: number;
  headRevNo: number;
  headRevisionId: string | null;
  supersedesRevisionId: string | null;
}): void {
  if (input.expectedHeadRevNo !== input.headRevNo) {
    throw new KoinosError('head_moved', 'The decision changed since you opened it', {
      headRevNo: input.headRevNo,
    });
  }
  if (input.supersedesRevisionId !== input.headRevisionId) {
    throw new KoinosError('conflict', 'This proposal was made on an older head; propose again', {
      headRevNo: input.headRevNo,
    });
  }
}
