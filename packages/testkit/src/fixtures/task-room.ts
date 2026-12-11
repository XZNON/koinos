import type { Db } from '@koinos/db';
import { randomBytes } from 'node:crypto';
import { roomWithMaster, type RoomWithMaster } from './room-with-master.js';

export interface TaskRoom extends RoomWithMaster {
  /** Specialist accepting `verify` for team `qa`. */
  qaAgentId: string;
  /** Specialist accepting `work` for team `frontend`. */
  devAgentId: string;
  /** Persons in the room besides `person` (lead, controller and task owner): assignee, reviewer. */
  assignee: RoomWithMaster['extraMembers'][number];
  reviewer: RoomWithMaster['extraMembers'][number];
  /** An `ask_only` member. */
  askOnly: RoomWithMaster['extraMembers'][number];
  /** A person in the workspace without access to the room. */
  stranger: RoomWithMaster['extraMembers'][number];
}

async function specialist(
  db: Db,
  f: RoomWithMaster,
  team: string,
  accepts: string[],
  toolGrant: string[],
): Promise<string> {
  const principal = await db
    .insertInto('principal')
    .values({
      workspace_id: f.workspaceId,
      kind: 'agent',
      display_name: `${team} ${randomBytes(3).toString('hex')}`,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  await db
    .insertInto('agent_definition')
    .values({
      workspace_id: f.workspaceId,
      principal_id: principal.id,
      version: 1,
      kind: 'specialist',
      template_key: accepts.includes('verify') ? 'reviewer' : 'worker',
      scope: 'room',
      room_id: f.roomId,
      team,
      accepts,
      model_route: 'turns.default',
      tool_grant: toolGrant,
      system_prompt: `You are the ${team} specialist.`,
      direction: 'Be brief.',
    })
    .execute();
  await db
    .insertInto('room_member')
    .values({
      workspace_id: f.workspaceId,
      room_id: f.roomId,
      principal_id: principal.id,
      access: 'direct',
      added_by: f.person.principalId,
    })
    .execute();
  return principal.id;
}

/**
 * A room (see `roomWithMaster`) for task tests: `person` is lead, controller and the usual task owner;
 * a QA and a Frontend specialist, a person assignee, a reviewer, an `ask_only` member and a stranger.
 */
export async function taskRoom(db: Db): Promise<TaskRoom> {
  const f = await roomWithMaster(db, { extraMembers: 4 });
  const [assignee, reviewer, askOnly, stranger] = f.extraMembers;
  if (!assignee || !reviewer || !askOnly || !stranger) throw new Error('fixture members missing');
  await db
    .updateTable('room_member')
    .set({ access: 'ask_only' })
    .where('room_id', '=', f.roomId)
    .where('principal_id', '=', askOnly.principalId)
    .execute();
  await db
    .deleteFrom('room_member')
    .where('room_id', '=', f.roomId)
    .where('principal_id', '=', stranger.principalId)
    .execute();
  const grant = ['get', 'reply', 'report', 'checkpoint', 'request_input'];
  return {
    ...f,
    qaAgentId: await specialist(db, f, 'qa', ['verify'], grant),
    devAgentId: await specialist(db, f, 'frontend', ['work'], [...grant, 'delegate']),
    assignee,
    reviewer,
    askOnly,
    stranger,
  };
}
