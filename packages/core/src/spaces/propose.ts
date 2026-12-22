import type { ProposeSpaceInput, ProposeSpaceOutput } from '@koinos/contracts';
import type { Tx } from '@koinos/db';
import { sql } from 'kysely';
import type { Actor } from '../authz/actor.js';
import { roomAccessOf } from '../authz/readers.js';
import { appendEvent } from '../feed/append.js';
import { writeNotification } from '../notifications/write.js';
import { canCreate } from './authority.js';
import { createSpacesTx } from './create.js';
import { resolveProposal } from './resolve.js';
import { agentSpacesMode } from './settings.js';

/**
 * Records an agent's space proposal in `roomId` (D25), in the caller's transaction. Code resolves the
 * names and checks the structure first. Under `ask` the proposal waits and the acting-for person is
 * told (P2). Under `allow` the places are created at once with the acting-for person as actor, only
 * when `canCreate` holds for them and they read the proposal room; otherwise it waits (`fell_back`).
 * The agent is never the actor of a place write (INV-32).
 */
export async function proposeSpaceTx(
  tx: Tx,
  p: {
    agent: Actor;
    actingFor: Actor;
    roomId: string;
    input: ProposeSpaceInput;
    runId?: string | undefined;
  },
): Promise<ProposeSpaceOutput> {
  const { agent, actingFor } = p;
  const resolved = await resolveProposal(tx, agent.workspaceId, p.roomId, p.input);
  const allow = (await agentSpacesMode(tx, agent.workspaceId)) === 'allow';
  const authorized =
    allow &&
    (await canCreate(tx, actingFor, { houseId: resolved.houseId })) &&
    (await roomAccessOf(tx, agent.workspaceId, actingFor.principalId, p.roomId)).access ===
      'direct';
  const base = {
    workspace_id: agent.workspaceId,
    room_id: p.roomId,
    proposed_by: agent.principalId,
    acting_for_principal_id: actingFor.principalId,
    proposed_in_run_id: p.runId ?? null,
    house_id: resolved.houseId,
    new_house_name: resolved.newHouseName,
    rooms: JSON.stringify(resolved.rooms),
  };
  if (authorized) {
    const row = await tx
      .insertInto('space_proposal')
      .values({
        ...base,
        state: 'approved',
        created_via: 'allow',
        decided_by: actingFor.principalId,
        decided_at: sql`now()`,
      })
      .returningAll()
      .executeTakeFirstOrThrow();
    const created = await createSpacesTx(tx, actingFor, row);
    await tx
      .updateTable('space_proposal')
      .set({ created_house_id: created.houseId, created_room_ids: created.roomIds })
      .where('id', '=', row.id)
      .execute();
    await appendEvent(tx, {
      workspaceId: agent.workspaceId,
      roomId: p.roomId,
      kind: 'space_proposal.approved',
      subjectKind: 'space_proposal',
      subjectId: row.id,
      actorPrincipalId: actingFor.principalId,
      realPrincipalId: actingFor.realPrincipalId,
      payload: {
        proposalId: row.id,
        state: 'approved',
        via: 'allow',
        houseId: created.houseId,
        roomIds: created.roomIds,
      },
    });
    return {
      proposal_id: row.id,
      state: 'approved',
      fell_back: false,
      house_id: created.houseId,
      room_ids: created.roomIds,
    };
  }
  const row = await tx
    .insertInto('space_proposal')
    .values({ ...base, fell_back: allow })
    .returningAll()
    .executeTakeFirstOrThrow();
  await appendEvent(tx, {
    workspaceId: agent.workspaceId,
    roomId: p.roomId,
    kind: 'space_proposal.proposed',
    subjectKind: 'space_proposal',
    subjectId: row.id,
    actorPrincipalId: agent.principalId,
    realPrincipalId: agent.realPrincipalId,
    payload: { proposalId: row.id, state: 'proposed', fellBack: allow },
  });
  await writeNotification(tx, {
    workspaceId: agent.workspaceId,
    principalId: actingFor.principalId,
    priority: 2,
    kind: 'space_proposal',
    roomId: p.roomId,
    subjectKind: 'space_proposal',
    subjectId: row.id,
    dedupeKey: `space_proposal:${row.id}`,
  });
  return {
    proposal_id: row.id,
    state: 'proposed',
    fell_back: allow,
    house_id: null,
    room_ids: [],
  };
}
