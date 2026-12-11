import type { Db } from '@koinos/db';
import { randomBytes } from 'node:crypto';
import { memberWithHome, type MemberWithHome } from './member-with-home.js';

export interface RoomWithMasterOptions {
  /** Reuse a workspace; by default a new standalone workspace is created. */
  workspaceId?: string;
  /** Room name; default "Checkout". */
  name?: string;
  /** A `private` room instead of a shared one (the "Backend" room of the INV-05 fixtures). */
  private?: boolean;
  /** Further people in the room, each with a Home. */
  extraMembers?: number;
  /** The person in the room; by default a new member of the workspace. */
  person?: MemberWithHome;
  /** Tool grant of the master's definition. */
  toolGrant?: string[];
}

export interface RoomWithMaster {
  workspaceId: string;
  houseId: string;
  roomId: string;
  person: MemberWithHome;
  extraMembers: MemberWithHome[];
  masterAgentId: string;
  masterDefinitionId: string;
}

/**
 * A workspace (unless given), a House, a room whose member `person` is also its controller and lead,
 * a room-master agent with version 1 of a definition, and `direct` rows for every member and the
 * master, by SQL. Build a second room with `{ workspaceId, private: true, name: 'Backend' }` to get a
 * room that the first room's audience cannot read.
 */
export async function roomWithMaster(
  db: Db,
  options: RoomWithMasterOptions = {},
): Promise<RoomWithMaster> {
  const suffix = randomBytes(4).toString('hex');
  const person = options.person ?? (await memberWithHome(db, { workspaceId: options.workspaceId }));
  const workspaceId = person.workspaceId;
  const extraMembers: MemberWithHome[] = [];
  for (let i = 0; i < (options.extraMembers ?? 0); i++) {
    extraMembers.push(await memberWithHome(db, { workspaceId }));
  }
  const house = await db
    .insertInto('house')
    .values({ workspace_id: workspaceId, name: `House ${suffix}` })
    .returning('id')
    .executeTakeFirstOrThrow();
  const master = await db
    .insertInto('principal')
    .values({ workspace_id: workspaceId, kind: 'agent', display_name: `Master ${suffix}` })
    .returning('id')
    .executeTakeFirstOrThrow();
  const room = await db
    .insertInto('room')
    .values({
      workspace_id: workspaceId,
      house_id: house.id,
      kind: options.private ? 'private' : 'room',
      name: options.name ?? 'Checkout',
      master_agent_id: master.id,
      lead_principal_id: person.principalId,
      controller_principal_id: person.principalId,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  const definition = await db
    .insertInto('agent_definition')
    .values({
      workspace_id: workspaceId,
      principal_id: master.id,
      version: 1,
      kind: 'room_master',
      template_key: 'room-master',
      scope: 'room',
      room_id: room.id,
      model_route: 'turns.default',
      tool_grant: options.toolGrant ?? [
        'get',
        'reply',
        'save_draft',
        'propose_decision',
        'delegate',
        'ask',
        'propose_send',
        'direct_task',
      ],
      system_prompt: 'You are the room master.',
      direction: 'Be brief.',
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  const members = [person.principalId, ...extraMembers.map((m) => m.principalId), master.id];
  await db
    .insertInto('room_member')
    .values(
      members.map((principal_id) => ({
        workspace_id: workspaceId,
        room_id: room.id,
        principal_id,
        access: 'direct',
        added_by: person.principalId,
      })),
    )
    .execute();
  return {
    workspaceId,
    houseId: house.id,
    roomId: room.id,
    person,
    extraMembers,
    masterAgentId: master.id,
    masterDefinitionId: definition.id,
  };
}
