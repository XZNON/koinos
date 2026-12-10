import type { Db } from '@koinos/db';
import { randomBytes } from 'node:crypto';
import { memberWithHome, type MemberWithHome } from './member-with-home.js';

export interface SendRoomOptions {
  /** Also create a live `forge_installation` for the workspace (C-4). */
  installation?: boolean;
}

export interface SendRoom {
  workspaceId: string;
  houseId: string;
  roomId: string;
  /** Lead and controller. */
  lead: MemberWithHome;
  /** Holds `publisher`; has an `atlassian_account_id`. */
  publisher: MemberWithHome;
  /** Holds `editor` only. */
  editor: MemberWithHome;
  /** Plain `direct` member without roles. */
  member: MemberWithHome;
  /** `ask_only` member: cannot read artifacts (INV-04). */
  askOnly: MemberWithHome;
  /** A person in the workspace without a row in the room. */
  stranger: MemberWithHome;
  cloudId: string | null;
  /** The live installation's ID, when `installation` was set. */
  installationId: string | null;
  /** The publisher's `atlassian_account_id`. */
  publisherAccountId: string;
}

/**
 * A House room, by SQL, with a lead who is the controller, a publisher, an editor, a member, an
 * `ask_only` member and a stranger; optionally with a live Forge installation.
 */
export async function sendRoom(db: Db, options: SendRoomOptions = {}): Promise<SendRoom> {
  const suffix = randomBytes(4).toString('hex');
  const lead = await memberWithHome(db);
  const workspaceId = lead.workspaceId;
  const [publisher, editor, member, askOnly, stranger] = await Promise.all([
    memberWithHome(db, { workspaceId }),
    memberWithHome(db, { workspaceId }),
    memberWithHome(db, { workspaceId }),
    memberWithHome(db, { workspaceId }),
    memberWithHome(db, { workspaceId }),
  ]);
  await db
    .updateTable('principal')
    .set({ atlassian_account_id: `acct-${suffix}` })
    .where('id', '=', publisher.principalId)
    .execute();
  const house = await db
    .insertInto('house')
    .values({ workspace_id: workspaceId, name: `House ${suffix}` })
    .returning('id')
    .executeTakeFirstOrThrow();
  const room = await db
    .insertInto('room')
    .values({
      workspace_id: workspaceId,
      house_id: house.id,
      kind: 'room',
      name: `Sends ${suffix}`,
      lead_principal_id: lead.principalId,
      controller_principal_id: lead.principalId,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  await db
    .insertInto('house_grant')
    .values(
      [lead, publisher, editor, member, askOnly].map((m) => ({
        workspace_id: workspaceId,
        house_id: house.id,
        principal_id: m.principalId,
        level: 'explicit' as const,
        is_admin: m === lead,
      })),
    )
    .execute();
  const rows: [MemberWithHome, 'direct' | 'ask_only', string[]][] = [
    [lead, 'direct', []],
    [publisher, 'direct', ['publisher']],
    [editor, 'direct', ['editor']],
    [member, 'direct', []],
    [askOnly, 'ask_only', []],
  ];
  await db
    .insertInto('room_member')
    .values(
      rows.map(([m, access, roles]) => ({
        workspace_id: workspaceId,
        room_id: room.id,
        principal_id: m.principalId,
        access,
        roles,
        added_by: lead.principalId,
      })),
    )
    .execute();
  let cloudId: string | null = null;
  let installationId: string | null = null;
  if (options.installation) {
    cloudId = `cloud-${suffix}`;
    installationId = `inst-${suffix}`;
    await db
      .insertInto('forge_installation')
      .values({
        installation_id: `inst-${suffix}`,
        workspace_id: workspaceId,
        cloud_id: cloudId,
        site_url: `https://site-${suffix}.atlassian.net`,
        environment_id: 'env-1',
      })
      .execute();
  }
  return {
    workspaceId,
    houseId: house.id,
    roomId: room.id,
    lead,
    publisher,
    editor,
    member,
    askOnly,
    stranger,
    cloudId,
    installationId,
    publisherAccountId: `acct-${suffix}`,
  };
}
