import type { Db } from '@koinos/db';

export interface ForgeInstallationFixture {
  installationId: string;
  workspaceId: string;
  siteUrl: string;
  principalId: string;
  accountId: string;
  homeRoomId: string;
}

async function installation(db: Db, tag: string): Promise<ForgeInstallationFixture> {
  const installationId = `inst-${tag}-${crypto.randomUUID()}`;
  const siteUrl = `https://site-${tag}.atlassian.net`;
  const accountId = 'shared-atlassian-account';
  const ws = await db
    .insertInto('workspace')
    .values({ name: `site-${tag}.atlassian.net`, origin: 'forge' })
    .returning('id')
    .executeTakeFirstOrThrow();
  await db
    .insertInto('forge_installation')
    .values({
      installation_id: installationId,
      workspace_id: ws.id,
      cloud_id: `cloud-${tag}`,
      site_url: siteUrl,
      environment_id: 'env-1',
    })
    .execute();
  const p = await db
    .insertInto('principal')
    .values({
      workspace_id: ws.id,
      kind: 'user',
      display_name: 'Same Person',
      is_admin: true,
      atlassian_account_id: accountId,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  const room = await db
    .insertInto('room')
    .values({ workspace_id: ws.id, kind: 'home', name: 'Home', owner_principal_id: p.id })
    .returning('id')
    .executeTakeFirstOrThrow();
  await db
    .insertInto('room_member')
    .values({
      workspace_id: ws.id,
      room_id: room.id,
      principal_id: p.id,
      access: 'direct',
      added_by: p.id,
    })
    .execute();
  return {
    installationId,
    workspaceId: ws.id,
    siteUrl,
    principalId: p.id,
    accountId,
    homeRoomId: room.id,
  };
}

/**
 * Two installations on two sites with identical person (same Atlassian accountId and display
 * name) and an identical Home each, by SQL (INV-02).
 */
export async function forgeInstallationPair(
  db: Db,
): Promise<{ a: ForgeInstallationFixture; b: ForgeInstallationFixture }> {
  return { a: await installation(db, 'a'), b: await installation(db, 'b') };
}
