import type { Db } from '@koinos/db';
import { sql } from 'kysely';
import { randomBytes } from 'node:crypto';
import { decisionRooms, type DecisionRooms } from './decision-rooms.js';
import { memberWithHome, type MemberWithHome } from './member-with-home.js';

export interface AskRooms extends DecisionRooms {
  /** The Backend master agent (an explicit House grant; no row in Frontend). */
  backendMasterId: string;
  /** A private Backend message nobody in Frontend may read. */
  backendPrivateMessageId: string;
  backendPrivateText: string;
  /**
   * `disclosure_owner` of Backend who also has a `direct` row in Frontend (journey step 10), so
   * they can grant clearance on a Frontend send.
   */
  crossOwner: MemberWithHome;
}

/**
 * `decisionRooms` plus what S10 needs: a Backend master agent, a private Backend message, the
 * Frontend lead and master as `ask_only` members of Backend, and a Backend disclosure owner who
 * can also read Frontend (S10).
 */
export async function askRooms(db: Db): Promise<AskRooms> {
  const r = await decisionRooms(db);
  const suffix = randomBytes(4).toString('hex');
  const crossOwner = await memberWithHome(db, { workspaceId: r.workspaceId });
  const master = await db
    .insertInto('principal')
    .values({
      workspace_id: r.workspaceId,
      kind: 'agent',
      display_name: `Backend master ${suffix}`,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  await db
    .insertInto('agent_definition')
    .values({
      workspace_id: r.workspaceId,
      principal_id: master.id,
      version: 1,
      kind: 'room_master',
      template_key: 'room-master',
      scope: 'room',
      room_id: r.backendId,
      accepts: ['ask'],
      model_route: 'turns.default',
      tool_grant: ['get', 'reply', 'report', 'checkpoint'],
      system_prompt: 'You are the Backend master.',
      direction: 'Be brief.',
    })
    .execute();
  await db
    .insertInto('house_grant')
    .values([
      {
        workspace_id: r.workspaceId,
        house_id: r.houseId,
        principal_id: master.id,
        level: 'explicit' as const,
        is_admin: false,
      },
      {
        workspace_id: r.workspaceId,
        house_id: r.houseId,
        principal_id: crossOwner.principalId,
        level: 'explicit' as const,
        is_admin: false,
      },
    ])
    .execute();
  // The Frontend master may ask (07 `ask`); the decision fixture's grant predates the tool.
  await db
    .updateTable('agent_definition')
    .set({ tool_grant: ['get', 'reply', 'save_draft', 'propose_decision', 'propose_send', 'ask'] })
    .where('principal_id', '=', r.masterAgentId)
    .execute();
  await db
    .updateTable('room')
    .set({ master_agent_id: master.id })
    .where('id', '=', r.backendId)
    .execute();
  const member = (
    roomId: string,
    principalId: string,
    access: 'direct' | 'ask_only',
    roles: string[],
  ) => ({
    workspace_id: r.workspaceId,
    room_id: roomId,
    principal_id: principalId,
    access,
    roles,
    added_by: r.authority.principalId,
  });
  await db
    .insertInto('room_member')
    .values([
      member(r.backendId, master.id, 'direct', []),
      member(r.backendId, crossOwner.principalId, 'direct', ['disclosure_owner']),
      member(r.frontendId, crossOwner.principalId, 'direct', []),
      member(r.backendId, r.lead.principalId, 'ask_only', []),
      member(r.backendId, r.masterAgentId, 'ask_only', []),
    ])
    .execute();
  const backendPrivateText = `Backend-only secret ${suffix}`;
  const seq = await db
    .updateTable('room')
    .set({ last_seq: sql<string>`last_seq + 1` })
    .where('id', '=', r.backendId)
    .returning('last_seq')
    .executeTakeFirstOrThrow();
  const message = await db
    .insertInto('message')
    .values({
      workspace_id: r.workspaceId,
      room_id: r.backendId,
      seq: seq.last_seq,
      author_principal_id: r.authority.principalId,
      real_principal_id: r.authority.principalId,
      body: backendPrivateText,
      addressed_ids: [],
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  return {
    ...r,
    backendMasterId: master.id,
    backendPrivateMessageId: message.id,
    backendPrivateText,
    crossOwner,
  };
}
