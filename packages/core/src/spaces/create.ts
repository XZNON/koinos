import type { Tx } from '@koinos/db';
import type { Actor } from '../authz/actor.js';
import { authorizeHouse } from '../authz/load.js';
import { createHouseTx } from '../places/houses.js';
import { createRoomTx } from '../places/rooms.js';
import { revalidateProposal, type StoredRoom } from './resolve.js';

export interface ProposalRow {
  id: string;
  workspace_id: string;
  room_id: string;
  house_id: string | null;
  new_house_name: string | null;
  rooms: unknown;
}

/**
 * Creates the Houses and rooms of a proposal in the caller's transaction, as `actor`, a person
 * (INV-32): the creating transaction re-checks DN-6 (`createHouseTx`, `createRoomTx`) and revalidates
 * the proposal. A failure rolls everything back. The actor leads each room unless a lead was named,
 * and for a new House becomes its admin; named people get an `explicit` grant there.
 */
export async function createSpacesTx(
  tx: Tx,
  actor: Actor,
  proposal: ProposalRow,
): Promise<{ houseId: string | null; roomIds: string[] }> {
  const rooms = proposal.rooms as StoredRoom[];
  await revalidateProposal(tx, actor.workspaceId, proposal.room_id, rooms);
  let houseId = proposal.house_id;
  let createdHouseId: string | null = null;
  if (!houseId) {
    houseId = await createHouseTx(tx, actor, proposal.new_house_name ?? '', proposal.id);
    createdHouseId = houseId;
    // The actor holds the authority to grant here, by the same check the Admin path uses.
    await authorizeHouse(tx, actor, houseId, 'house.grants.set');
    const people = [...new Set(rooms.flatMap((r) => r.memberIds))].filter(
      (id) => id !== actor.principalId,
    );
    if (people.length > 0) {
      await tx
        .insertInto('house_grant')
        .values(
          people.map((principal_id) => ({
            workspace_id: actor.workspaceId,
            house_id: houseId!,
            principal_id,
            level: 'explicit',
            is_admin: false,
          })),
        )
        .onConflict((oc) => oc.columns(['house_id', 'principal_id']).doNothing())
        .execute();
    }
  }
  const roomIds: string[] = [];
  for (const r of rooms) {
    roomIds.push(
      await createRoomTx(
        tx,
        actor,
        { houseId, kind: 'room', name: r.name, memberIds: r.memberIds, agentIds: r.agentIds },
        {
          leadPrincipalId: r.leadId ?? undefined,
          purpose: r.purpose,
          spaceProposalId: proposal.id,
        },
      ),
    );
  }
  return { houseId: createdHouseId, roomIds };
}
