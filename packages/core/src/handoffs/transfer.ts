import type { AcceptHandoffBody, HandoffDto } from '@koinos/contracts';
import type { Tx } from '@koinos/db';
import type { Actor } from '../authz/actor.js';

import { KoinosError } from '../errors.js';
import { checkpointState, isQuiet } from './checkpoint.js';
import { toHandoffDto, type HandoffRow } from './dto.js';
import { nextState } from './rules.js';
import { settleTransfer } from './settle.js';
import { byActor, closeHandoff } from './shared.js';
import type { LockedTarget } from './target.js';

/**
 * Accept for kind `transfer` (05 Handoff: full transfer), after the recipient and receipt checks:
 * the offer must be open and `expectedGeneration` must equal both the stored value and the target's
 * `ownership_generation` (409). A quiet target settles at once (200). Otherwise the handoff becomes
 * `pending_checkpoint` (202), the freeze begins, and the attempt-end or dispatch-end hook settles it
 * in the transaction that makes the target quiet. The target and its tasks are locked by the caller.
 */
export async function acceptTransfer(
  tx: Tx,
  actor: Actor,
  handoff: HandoffRow,
  target: LockedTarget,
  body: AcceptHandoffBody,
): Promise<{ status: number; body: HandoffDto }> {
  const to = nextState('accept_transfer', 'transfer', handoff.state as never);
  if (!to || new Date() >= handoff.offer_expires_at) {
    throw new KoinosError('conflict', 'This offer can no longer be accepted');
  }
  const expected = body.expectedGeneration;
  if (expected !== handoff.expected_generation || expected !== target.ownershipGeneration) {
    throw new KoinosError('stale_generation', 'Ownership changed; reload and retry', {
      generation: target.ownershipGeneration,
    });
  }
  if (target.owner !== handoff.from_principal_id) {
    throw new KoinosError('conflict', 'The offering person no longer owns this');
  }
  const by = byActor(actor);
  if (isQuiet(await checkpointState(tx, target))) {
    return {
      status: 200,
      body: await toHandoffDto(tx, await settleTransfer(tx, handoff, target, by)),
    };
  }
  const row = await closeHandoff(tx, handoff, target, to, by);
  return { status: 202, body: await toHandoffDto(tx, row) };
}
