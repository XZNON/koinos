import { randomBytes } from 'node:crypto';
import type { Db } from '../src/client.js';

/** Minimal row builders for schema-level tests; domain fixtures live in `testkit` (S0b). */

export async function insertWorkspace(
  db: Db,
  opts: { origin?: 'standalone' | 'forge'; demoMode?: boolean } = {},
): Promise<string> {
  const row = await db
    .insertInto('workspace')
    .values({
      name: `ws-${randomBytes(3).toString('hex')}`,
      origin: opts.origin ?? 'standalone',
      demo_mode: opts.demoMode ?? false,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  return row.id;
}

export async function insertPrincipal(
  db: Db,
  workspaceId: string,
  opts: { kind?: 'user' | 'agent' | 'system'; simulated?: boolean } = {},
): Promise<string> {
  const row = await db
    .insertInto('principal')
    .values({
      workspace_id: workspaceId,
      kind: opts.kind ?? 'user',
      display_name: `p-${randomBytes(3).toString('hex')}`,
      simulated: opts.simulated ?? false,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  return row.id;
}

/** A Home room owned by `ownerId` (the only room kind that needs no House). */
export async function insertHome(db: Db, workspaceId: string, ownerId: string): Promise<string> {
  const row = await db
    .insertInto('room')
    .values({
      workspace_id: workspaceId,
      kind: 'home',
      name: 'Home',
      owner_principal_id: ownerId,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  return row.id;
}

/** Workspace with one user principal and its Home. */
export async function insertMember(
  db: Db,
  opts: { demoMode?: boolean } = {},
): Promise<{ workspaceId: string; principalId: string; roomId: string }> {
  const workspaceId = await insertWorkspace(db, opts);
  const principalId = await insertPrincipal(db, workspaceId);
  const roomId = await insertHome(db, workspaceId, principalId);
  return { workspaceId, principalId, roomId };
}

/** Constraint violation details as thrown by `pg` through Kysely. */
export function pgError(code: string, constraint?: string) {
  return constraint ? { code, constraint } : { code };
}
