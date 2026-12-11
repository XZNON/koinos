import type { Tx } from '@koinos/db';
import { sql } from 'kysely';
import { createAgentFromTemplate } from '../runs/definitions.js';

/**
 * The owner's personal agent (V1-05), created lazily in the transaction of the first Home message
 * (orchestrator ruling 6): the principal, its definition version 1 and its `direct` Home membership.
 * An advisory lock on the owner makes two first messages create one agent.
 */
export async function ensurePersonalAgent(
  tx: Tx,
  input: { workspaceId: string; ownerPrincipalId: string; homeRoomId: string },
): Promise<string> {
  await sql`SELECT pg_advisory_xact_lock(hashtextextended(${`personal-agent:${input.ownerPrincipalId}`}, 0))`.execute(
    tx,
  );
  const existing = await tx
    .selectFrom('principal as p')
    .innerJoin('agent_definition as d', 'd.principal_id', 'p.id')
    .select('p.id')
    .where('p.workspace_id', '=', input.workspaceId)
    .where('p.acts_for_principal_id', '=', input.ownerPrincipalId)
    .where('p.kind', '=', 'agent')
    .where('p.status', '=', 'active')
    .where('d.kind', '=', 'personal')
    .executeTakeFirst();
  if (existing) return existing.id;
  const owner = await tx
    .selectFrom('principal')
    .select('display_name')
    .where('id', '=', input.ownerPrincipalId)
    .executeTakeFirstOrThrow();
  const { principalId } = await createAgentFromTemplate(tx, {
    workspaceId: input.workspaceId,
    templateKey: 'personal',
    place: { scope: 'room', roomId: input.homeRoomId },
    displayName: `${owner.display_name}'s agent`,
    actsForPrincipalId: input.ownerPrincipalId,
  });
  await tx
    .insertInto('room_member')
    .values({
      workspace_id: input.workspaceId,
      room_id: input.homeRoomId,
      principal_id: principalId,
      access: 'direct',
      added_by: input.ownerPrincipalId,
    })
    .execute();
  return principalId;
}
