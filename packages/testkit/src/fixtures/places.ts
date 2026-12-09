import type { Db } from '@koinos/db';
import {
  memberWithHome,
  type MemberWithHome,
  type MemberWithHomeOptions,
} from './member-with-home.js';

export interface HouseFixture {
  workspaceId: string;
  houseId: string;
  /** Workspace admin with no grant and no room row: organization membership alone. */
  admin: MemberWithHome;
  /** House admin (full grant, `is_admin`), lead of `room` and `workroom`. */
  houseAdmin: MemberWithHome;
  /** Full grant, no rows. */
  full: MemberWithHome;
  /** Explicit grant with a row in `room` and `privateRoom` (lead of `privateRoom`). */
  explicit: MemberWithHome;
  /** A workspace member with no grant and no row anywhere. */
  outsider: MemberWithHome;
  /** An `agent` principal with a `direct` row in `room`. */
  agentId: string;
  room: { id: string };
  privateRoom: { id: string };
  workroom: { id: string; originTaskId: string };
}

/** Identical fixtures in two workspaces (INV-02). Display names match, IDs differ. */
export interface TwoWorkspaces {
  a: HouseFixture;
  b: HouseFixture;
}

type Overrides = Pick<MemberWithHomeOptions, 'passwordHash'>;

/**
 * One workspace with a House, five people in the five access situations of INV-03, one agent,
 * and a shared room, a private room and a workroom. Built by SQL, without events.
 */
export async function houseWith(db: Db, overrides: Overrides = {}): Promise<HouseFixture> {
  const admin = await memberWithHome(db, { ...overrides, isAdmin: true, displayName: 'Admin' });
  const workspaceId = admin.workspaceId;
  const person = (displayName: string): Promise<MemberWithHome> =>
    memberWithHome(db, { ...overrides, workspaceId, displayName });
  const [houseAdmin, full, explicit, outsider] = [
    await person('House admin'),
    await person('Full member'),
    await person('Explicit member'),
    await person('Outsider'),
  ];
  const house = await db
    .insertInto('house')
    .values({ workspace_id: workspaceId, name: 'Apollo' })
    .returning('id')
    .executeTakeFirstOrThrow();
  const grant = (m: MemberWithHome, level: 'full' | 'explicit', isAdmin = false) =>
    db
      .insertInto('house_grant')
      .values({
        workspace_id: workspaceId,
        house_id: house.id,
        principal_id: m.principalId,
        level,
        is_admin: isAdmin,
      })
      .execute();
  await grant(houseAdmin, 'full', true);
  await grant(full, 'full');
  await grant(explicit, 'explicit');

  const agent = await db
    .insertInto('principal')
    .values({ workspace_id: workspaceId, kind: 'agent', display_name: 'Room agent' })
    .returning('id')
    .executeTakeFirstOrThrow();

  const makeRoom = async (
    kind: 'room' | 'private' | 'workroom',
    name: string,
    lead: MemberWithHome,
    originTaskId?: string,
  ): Promise<{ id: string }> => {
    const room = await db
      .insertInto('room')
      .values({
        workspace_id: workspaceId,
        house_id: house.id,
        kind,
        name,
        lead_principal_id: lead.principalId,
        origin_task_id: originTaskId ?? null,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    return room;
  };
  const row = (roomId: string, principalId: string, roles: string[] = []) =>
    db
      .insertInto('room_member')
      .values({
        workspace_id: workspaceId,
        room_id: roomId,
        principal_id: principalId,
        access: 'direct',
        roles,
        added_by: houseAdmin.principalId,
      })
      .execute();

  const room = await makeRoom('room', 'General', houseAdmin);
  await row(room.id, houseAdmin.principalId, ['publisher']);
  await row(room.id, explicit.principalId);
  await row(room.id, agent.id);
  const privateRoom = await makeRoom('private', 'Secret', explicit);
  await row(privateRoom.id, explicit.principalId);

  const task = await db
    .insertInto('task')
    .values({
      workspace_id: workspaceId,
      room_id: room.id,
      requested_in_room_id: room.id,
      output_room_id: room.id,
      kind: 'work',
      title: 'Fixture task',
      brief: 'brief',
      expected_result: 'result',
      created_by: houseAdmin.principalId,
      owner_principal_id: houseAdmin.principalId,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  const workroom = await makeRoom('workroom', 'Work', houseAdmin, task.id);
  await row(workroom.id, houseAdmin.principalId);

  return {
    workspaceId,
    houseId: house.id,
    admin,
    houseAdmin,
    full,
    explicit,
    outsider,
    agentId: agent.id,
    room,
    privateRoom,
    workroom: { id: workroom.id, originTaskId: task.id },
  };
}

/** Two workspaces with identical fixtures (INV-02 route tests). */
export async function twoWorkspaces(db: Db, overrides: Overrides = {}): Promise<TwoWorkspaces> {
  return { a: await houseWith(db, overrides), b: await houseWith(db, overrides) };
}
