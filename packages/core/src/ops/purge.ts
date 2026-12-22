import { withTx, type Db } from '@koinos/db';
import { sql } from 'kysely';
import { KoinosError } from '../errors.js';
import { REINSTALL_WINDOW_MS } from '../forge/installations.js';

/**
 * Tables emptied for one workspace, children first (0001 has no cascading FKs). The order was
 * derived from the foreign-key graph; the integration test fails when a table is missing, so a
 * later migration cannot be forgotten. `workspace` and `forge_installation` go last.
 */
export const PURGE_ORDER = [
  'approval',
  'auth_session',
  'event',
  'handoff',
  'hold',
  'house_grant',
  'invitation',
  'judgment',
  'manifest',
  'personal_access_token',
  'room_member',
  'task_dependency',
  'action',
  'decision_revision',
  'publication',
  'artifact_revision',
  'decision',
  'artifact',
  'space_proposal',
  'run',
  'agent_definition',
  'attempt',
  'task',
  'reply_request',
  'message',
  'notification',
  'job',
  'command_receipt',
  'principal',
  'room',
  'house',
  'spend_day',
  'forge_installation',
  'workspace',
] as const;

/** Tables a purge never touches: sign-in accounts are global across workspaces, and the migration ledger. */
export const KEPT_TABLES = ['user_account', 'pgmigrations'] as const;

/** Rows of tables that have no `workspace_id` of their own, selected through their parent. */
function scope(table: string, id: string) {
  switch (table) {
    case 'task_dependency':
      return sql`task_id IN (SELECT id FROM task WHERE workspace_id = ${id})`;
    case 'decision_revision':
      return sql`decision_id IN (SELECT id FROM decision WHERE workspace_id = ${id})`;
    case 'artifact_revision':
      return sql`artifact_id IN (SELECT id FROM artifact WHERE workspace_id = ${id})`;
    case 'command_receipt':
      return sql`principal_id IN (SELECT id FROM principal WHERE workspace_id = ${id})`;
    case 'spend_day':
      return sql`scope = ${`ws:${id}`}`;
    case 'workspace':
      return sql`id = ${id}`;
    default:
      return sql`workspace_id = ${id}`;
  }
}

/**
 * Deletes a workspace and everything in it, in one transaction (DN-13). Preconditions: the
 * workspace has an installation, it was revoked at least 30 days ago, and `confirmName` equals the
 * workspace name. A standalone workspace has no installation and is refused. Any failure rolls
 * everything back.
 */
export async function purgeWorkspace(
  db: Db,
  workspaceId: string,
  confirmName: string,
  now: Date = new Date(),
): Promise<void> {
  await withTx(db, async (tx) => {
    const ws = await tx
      .selectFrom('workspace')
      .select('name')
      .where('id', '=', workspaceId)
      .forUpdate()
      .executeTakeFirst();
    if (!ws) throw new KoinosError('not_found', 'No such workspace');
    const inst = await tx
      .selectFrom('forge_installation')
      .select('revoked_at')
      .where('workspace_id', '=', workspaceId)
      .executeTakeFirst();
    if (!inst)
      throw new KoinosError('conflict', 'Only a workspace with a Forge installation can be purged');
    if (!inst.revoked_at || now.getTime() - inst.revoked_at.getTime() < REINSTALL_WINDOW_MS) {
      throw new KoinosError('conflict', 'The installation was not revoked at least 30 days ago');
    }
    if (confirmName !== ws.name) {
      throw new KoinosError('validation_failed', 'The confirmation name does not match');
    }
    for (const table of PURGE_ORDER) {
      if (table === 'space_proposal') {
        // Rooms and Houses point at the proposal that made them, and the proposal at them: break the cycle.
        for (const t of ['room', 'house']) {
          await sql`UPDATE ${sql.table(t)} SET space_proposal_id = NULL WHERE workspace_id = ${workspaceId}`.execute(
            tx,
          );
        }
      }
      await sql`DELETE FROM ${sql.table(table)} WHERE ${scope(table, workspaceId)}`.execute(tx);
    }
  });
}

export interface WorkspaceRow {
  id: string;
  origin: string;
  demoMode: boolean;
  installationId: string | null;
  siteUrl: string | null;
  createdAt: Date;
  revokedAt: Date | null;
}

/** Every workspace with its installation, newest first. Reads no token, hash or secret column. */
export async function listWorkspaces(db: Db): Promise<WorkspaceRow[]> {
  const rows = await db
    .selectFrom('workspace as w')
    .leftJoin('forge_installation as i', 'i.workspace_id', 'w.id')
    .select([
      'w.id',
      'w.origin',
      'w.demo_mode',
      'w.created_at',
      'i.installation_id',
      'i.site_url',
      'i.revoked_at',
    ])
    .orderBy('w.created_at', 'desc')
    .execute();
  return rows.map((r) => ({
    id: r.id,
    origin: r.origin,
    demoMode: r.demo_mode,
    installationId: r.installation_id,
    siteUrl: r.site_url,
    createdAt: r.created_at,
    revokedAt: r.revoked_at,
  }));
}
