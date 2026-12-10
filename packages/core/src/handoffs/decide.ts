import type { HandoffCommandBody, HandoffDto } from '@koinos/contracts';
import type { Db, Tx } from '@koinos/db';
import type { Actor } from '../authz/actor.js';
import { runCommand, type CommandOutcome } from '../commands/receipts.js';
import { KoinosError } from '../errors.js';
import { toHandoffDto, type HandoffRow } from './dto.js';
import { RULES, nextState } from './rules.js';
import { byActor, closeHandoff, loadPartyHandoff, lockHandoff } from './shared.js';
import { setController } from './target.js';

type Decision = 'decline' | 'cancel' | 'return' | 'revoke';

/** The party named in the 05 table must be the actor: the recipient, or the grantor (403). */
function assertRole(actor: Actor, row: HandoffRow, event: Decision): void {
  const expected = RULES[event].by === 'recipient' ? row.to_principal_id : row.from_principal_id;
  if (expected !== actor.principalId) {
    throw new KoinosError('forbidden', `Only the ${RULES[event].by} can do this`);
  }
}

/**
 * decline and return (recipient), cancel and revoke (grantor). Not a party: 404; wrong party: 403;
 * then the receipt; a state the event does not apply to: 409 `conflict`. Return and revoke hand
 * control back to the owner (Q1: NULL) and bump `control_generation`. Holds and approvals are never
 * touched (INV-15).
 */
function decide(
  event: Decision,
): (
  db: Db,
  actor: Actor,
  handoffId: string,
  body: HandoffCommandBody,
) => Promise<CommandOutcome<HandoffDto>> {
  return (db, actor, handoffId, body) =>
    runCommand<HandoffDto>(
      db,
      {
        principalId: actor.principalId,
        commandKey: body.commandKey,
        routeId: `POST /handoffs/:id/${event}`,
        authorize: async (d) => {
          assertRole(actor, await loadPartyHandoff(d, actor, handoffId), event);
        },
        params: { id: handoffId },
      },
      async (tx: Tx) => {
        const seen = await loadPartyHandoff(tx, actor, handoffId);
        const { handoff, target } = await lockHandoff(tx, seen);
        assertRole(actor, handoff, event);
        const to = nextState(event, handoff.kind as 'lease' | 'transfer', handoff.state as never);
        if (!to) throw new KoinosError('conflict', 'The handoff is no longer in that state');
        const row = await closeHandoff(tx, handoff, target, to, byActor(actor));
        if (event === 'return' || event === 'revoke') await setController(tx, target, null);
        return { status: 200, body: await toHandoffDto(tx, row) };
      },
    );
}

export const declineHandoffCommand = decide('decline');
export const cancelHandoffCommand = decide('cancel');
export const returnHandoffCommand = decide('return');
export const revokeHandoffCommand = decide('revoke');
