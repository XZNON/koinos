import type { Db } from '@koinos/db';
import { randomBytes } from 'node:crypto';
import { memberWithHome, type MemberWithHome } from './member-with-home.js';

export interface DecisionRooms {
  workspaceId: string;
  houseId: string;
  /** Room Backend: decisions live here. */
  backendId: string;
  /** Room Frontend: drafts and sends live here. */
  frontendId: string;
  /** Backend: `decision_authority`. */
  authority: MemberWithHome;
  /** Backend: plain proposer. */
  proposer: MemberWithHome;
  /** Backend: `disclosure_owner`. */
  disclosureOwner: MemberWithHome;
  /** Frontend: lead and controller. */
  lead: MemberWithHome;
  /** Frontend: `editor`. */
  editor: MemberWithHome;
  /** Frontend: `publisher`. */
  publisher: MemberWithHome;
  /** Frontend: `backup_reviewer` and `publisher`. */
  backup: MemberWithHome;
  /** Frontend: `override_stale`. */
  overrider: MemberWithHome;
  /** Frontend: `ask_only`. */
  askOnly: MemberWithHome;
  /** A House grant holder without a row in either room. */
  houseOnly: MemberWithHome;
  /** In the workspace with no grant. */
  outsider: MemberWithHome;
  /** The Frontend room master (an agent with a House grant, ruling 3). */
  masterAgentId: string;
  cloudId: string;
}

/**
 * House Apollo with rooms Backend and Frontend (S9). Members hold explicit House grants and `direct`
 * rows by SQL; the Frontend master agent has a House grant, so it reads house-scope decisions (I-1).
 * A live Forge installation exists so sends can be proposed.
 */
export async function decisionRooms(db: Db): Promise<DecisionRooms> {
  const suffix = randomBytes(4).toString('hex');
  const authority = await memberWithHome(db);
  const workspaceId = authority.workspaceId;
  const [
    proposer,
    disclosureOwner,
    lead,
    editor,
    publisher,
    backup,
    overrider,
    askOnly,
    houseOnly,
    outsider,
  ] = await Promise.all(Array.from({ length: 10 }, () => memberWithHome(db, { workspaceId })));
  const people = [
    proposer,
    disclosureOwner,
    lead,
    editor,
    publisher,
    backup,
    overrider,
    askOnly,
    houseOnly,
    outsider,
  ] as MemberWithHome[];
  const [
    proposerM,
    disclosureM,
    leadM,
    editorM,
    publisherM,
    backupM,
    overriderM,
    askOnlyM,
    houseOnlyM,
    outsiderM,
  ] = people as [
    MemberWithHome,
    MemberWithHome,
    MemberWithHome,
    MemberWithHome,
    MemberWithHome,
    MemberWithHome,
    MemberWithHome,
    MemberWithHome,
    MemberWithHome,
    MemberWithHome,
  ];
  await db
    .insertInto('principal')
    .values({ workspace_id: workspaceId, kind: 'system', display_name: 'Koinos' })
    .execute();
  const house = await db
    .insertInto('house')
    .values({ workspace_id: workspaceId, name: `Apollo ${suffix}` })
    .returning('id')
    .executeTakeFirstOrThrow();
  const makeRoom = async (name: string, lead_: MemberWithHome) =>
    (
      await db
        .insertInto('room')
        .values({
          workspace_id: workspaceId,
          house_id: house.id,
          kind: 'room',
          name,
          lead_principal_id: lead_.principalId,
          controller_principal_id: lead_.principalId,
        })
        .returning('id')
        .executeTakeFirstOrThrow()
    ).id;
  const backendId = await makeRoom('Backend', authority);
  const frontendId = await makeRoom('Frontend', leadM);
  const agent = await db
    .insertInto('principal')
    .values({ workspace_id: workspaceId, kind: 'agent', display_name: `Master ${suffix}` })
    .returning('id')
    .executeTakeFirstOrThrow();
  await db
    .insertInto('agent_definition')
    .values({
      workspace_id: workspaceId,
      principal_id: agent.id,
      version: 1,
      kind: 'room_master',
      template_key: 'room-master',
      scope: 'room',
      room_id: frontendId,
      model_route: 'turns.default',
      tool_grant: ['get', 'reply', 'save_draft', 'propose_decision', 'propose_send'],
      system_prompt: 'You are the room master.',
      direction: 'Be brief.',
    })
    .execute();
  await db
    .updateTable('room')
    .set({ master_agent_id: agent.id })
    .where('id', '=', frontendId)
    .execute();
  const granted = [
    authority,
    proposerM,
    disclosureM,
    leadM,
    editorM,
    publisherM,
    backupM,
    overriderM,
    askOnlyM,
    houseOnlyM,
  ];
  await db
    .insertInto('house_grant')
    .values(
      granted.map((m) => ({
        workspace_id: workspaceId,
        house_id: house.id,
        principal_id: m.principalId,
        level: 'explicit' as const,
        is_admin: m === authority,
      })),
    )
    .execute();
  await db
    .insertInto('house_grant')
    .values({
      workspace_id: workspaceId,
      house_id: house.id,
      principal_id: agent.id,
      level: 'explicit',
      is_admin: false,
    })
    .execute();
  const rows: [string, MemberWithHome, 'direct' | 'ask_only', string[]][] = [
    [backendId, authority, 'direct', ['decision_authority']],
    [backendId, proposerM, 'direct', []],
    [backendId, disclosureM, 'direct', ['disclosure_owner']],
    [frontendId, leadM, 'direct', []],
    [frontendId, editorM, 'direct', ['editor']],
    [frontendId, publisherM, 'direct', ['publisher']],
    [frontendId, backupM, 'direct', ['backup_reviewer', 'publisher']],
    [frontendId, overriderM, 'direct', ['override_stale']],
    [frontendId, askOnlyM, 'ask_only', []],
  ];
  await db
    .insertInto('room_member')
    .values([
      ...rows.map(([roomId, m, access, roles]) => ({
        workspace_id: workspaceId,
        room_id: roomId,
        principal_id: m.principalId,
        access,
        roles,
        added_by: authority.principalId,
      })),
      {
        workspace_id: workspaceId,
        room_id: frontendId,
        principal_id: agent.id,
        access: 'direct' as const,
        roles: [],
        added_by: authority.principalId,
      },
    ])
    .execute();
  await db
    .updateTable('principal')
    .set({ atlassian_account_id: `acct-${suffix}` })
    .where('id', '=', publisherM.principalId)
    .execute();
  await db
    .updateTable('principal')
    .set({ atlassian_account_id: `acct-b-${suffix}` })
    .where('id', '=', backupM.principalId)
    .execute();
  const cloudId = `cloud-${suffix}`;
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
  return {
    workspaceId,
    houseId: house.id,
    backendId,
    frontendId,
    authority,
    proposer: proposerM,
    disclosureOwner: disclosureM,
    lead: leadM,
    editor: editorM,
    publisher: publisherM,
    backup: backupM,
    overrider: overriderM,
    askOnly: askOnlyM,
    houseOnly: houseOnlyM,
    outsider: outsiderM,
    masterAgentId: agent.id,
    cloudId,
  };
}
