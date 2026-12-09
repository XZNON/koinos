import type { Db } from '@koinos/db';
import { withTx } from '@koinos/db';
import { KoinosError } from '../errors.js';
import { cancelQueuedRuns } from '../runs/end.js';
import { SYSTEM_PRINCIPAL_NAME } from '../places/workspaces.js';

/** Data of a revoked installation is kept this long; a reinstall inside it restores the workspace (09 §2.2, DN-13). */
export const REINSTALL_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;

export interface InstallationClaims {
  installationId: string;
  cloudId?: string | undefined;
  siteUrl?: string | undefined;
  environmentId?: string | undefined;
}

export interface Installation {
  installationId: string;
  workspaceId: string;
  cloudId: string;
  siteUrl: string;
  environmentId: string;
  revokedAt: Date | null;
}

const COLUMNS = [
  'installation_id',
  'workspace_id',
  'cloud_id',
  'site_url',
  'environment_id',
  'revoked_at',
] as const;

async function find(db: Db, installationId: string): Promise<Installation | null> {
  const row = await db
    .selectFrom('forge_installation')
    .select(COLUMNS)
    .where('installation_id', '=', installationId)
    .executeTakeFirst();
  return row
    ? {
        installationId: row.installation_id,
        workspaceId: row.workspace_id,
        cloudId: row.cloud_id,
        siteUrl: row.site_url,
        environmentId: row.environment_id,
        revokedAt: row.revoked_at,
      }
    : null;
}

export const getInstallation = find;

function hostOf(siteUrl: string): string {
  try {
    return new URL(siteUrl).host;
  } catch {
    return siteUrl;
  }
}

class LostRace extends Error {}

/**
 * Creates the workspace and installation in one transaction. The insert on the installation's
 * primary key decides a race: the loser rolls back, so no orphan workspace remains, and re-reads.
 */
async function create(db: Db, c: InstallationClaims): Promise<Installation> {
  if (!c.cloudId || !c.siteUrl || !c.environmentId) {
    throw new KoinosError('unauthenticated', 'Sign in to continue');
  }
  const { cloudId, siteUrl, environmentId } = c;
  try {
    await withTx(db, async (tx) => {
      const ws = await tx
        .insertInto('workspace')
        .values({ name: hostOf(siteUrl).slice(0, 100), origin: 'forge' })
        .returning('id')
        .executeTakeFirstOrThrow();
      const inserted = await tx
        .insertInto('forge_installation')
        .values({
          installation_id: c.installationId,
          workspace_id: ws.id,
          cloud_id: cloudId,
          site_url: siteUrl,
          environment_id: environmentId,
        })
        .onConflict((oc) => oc.column('installation_id').doNothing())
        .returning('installation_id')
        .executeTakeFirst();
      if (!inserted) throw new LostRace();
      await tx
        .insertInto('principal')
        .values({ workspace_id: ws.id, kind: 'system', display_name: SYSTEM_PRINCIPAL_NAME })
        .execute();
    });
  } catch (err) {
    if (!(err instanceof LostRace)) throw err;
  }
  const found = await find(db, c.installationId);
  if (!found) throw new KoinosError('internal', 'Installation could not be created');
  return found;
}

/**
 * The installation of a FIT (09 §2.2 step 2): created on first sight, never reused across
 * installations (DN-2). A revoked installation gives `installation_revoked`.
 */
export async function resolveInstallation(db: Db, c: InstallationClaims): Promise<Installation> {
  const existing = (await find(db, c.installationId)) ?? (await create(db, c));
  if (existing.revokedAt) {
    throw new KoinosError('installation_revoked', 'This Koinos installation was removed');
  }
  return existing;
}

/**
 * The `installed` trigger: idempotent. A revoked installation inside the 30-day window is
 * restored with its workspace (old sign-in sessions stay invalid); outside it, it stays revoked.
 * Without the context claims an unknown installation is created lazily by its first UI request.
 */
export async function installInstallation(
  db: Db,
  c: InstallationClaims,
  now: Date = new Date(),
): Promise<void> {
  const existing = await find(db, c.installationId);
  if (!existing) {
    if (c.cloudId && c.siteUrl && c.environmentId) await create(db, c);
    return;
  }
  if (!existing.revokedAt) return;
  if (now.getTime() - existing.revokedAt.getTime() > REINSTALL_WINDOW_MS) {
    throw new KoinosError('installation_revoked', 'This Koinos installation was removed');
  }
  await db
    .updateTable('forge_installation')
    .set({ revoked_at: null })
    .where('installation_id', '=', c.installationId)
    .execute();
}

/**
 * The `uninstalled` trigger: sets `revoked_at` and revokes every sign-in session and PAT of the
 * workspace, and fails its queued runs and their reply requests with `installation_revoked`
 * (`cancelQueuedRuns`), all in one transaction. Returns false when it was already revoked or
 * unknown (no-op). `unknown` actions keep their reconcile jobs.
 */
export async function revokeInstallation(
  db: Db,
  installationId: string,
  now: Date = new Date(),
): Promise<boolean> {
  return withTx(db, async (tx) => {
    const row = await tx
      .updateTable('forge_installation')
      .set({ revoked_at: now })
      .where('installation_id', '=', installationId)
      .where('revoked_at', 'is', null)
      .returning('workspace_id')
      .executeTakeFirst();
    if (!row) return false;
    await tx.deleteFrom('auth_session').where('workspace_id', '=', row.workspace_id).execute();
    await tx
      .updateTable('personal_access_token')
      .set({ revoked_at: now })
      .where('workspace_id', '=', row.workspace_id)
      .where('revoked_at', 'is', null)
      .execute();
    await cancelQueuedRuns(tx, row.workspace_id, 'installation_revoked');
    return true;
  });
}
