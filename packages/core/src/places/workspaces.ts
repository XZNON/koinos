import type { Db } from '@koinos/db';
import { withTx } from '@koinos/db';
import { KoinosError } from '../errors.js';

export const SYSTEM_PRINCIPAL_NAME = 'Koinos';

/**
 * Creates a standalone workspace (DN-2) and its `system` principal "Koinos", which CLI-issued
 * invitations use as `created_by`.
 */
export async function createStandaloneWorkspace(
  db: Db,
  name: string,
): Promise<{ workspaceId: string; systemPrincipalId: string }> {
  const trimmed = name.trim();
  if (trimmed.length === 0 || trimmed.length > 100) {
    throw new KoinosError('validation_failed', 'Workspace name must be 1 to 100 characters');
  }
  return withTx(db, async (tx) => {
    const ws = await tx
      .insertInto('workspace')
      .values({ name: trimmed, origin: 'standalone' })
      .returning('id')
      .executeTakeFirstOrThrow();
    const sys = await tx
      .insertInto('principal')
      .values({ workspace_id: ws.id, kind: 'system', display_name: SYSTEM_PRINCIPAL_NAME })
      .returning('id')
      .executeTakeFirstOrThrow();
    return { workspaceId: ws.id, systemPrincipalId: sys.id };
  });
}

/** The workspace's `system` principal; `not_found` when the workspace does not exist. */
export async function getSystemPrincipalId(db: Db, workspaceId: string): Promise<string> {
  const row = await db
    .selectFrom('principal')
    .select('id')
    .where('workspace_id', '=', workspaceId)
    .where('kind', '=', 'system')
    .orderBy('created_at')
    .executeTakeFirst();
  if (!row) throw new KoinosError('not_found', 'Workspace not found');
  return row.id;
}
