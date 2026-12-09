import { PrincipalKind, type PrincipalRef } from '@koinos/contracts';
import type { Db } from '@koinos/db';
import type { Actor } from '../authz/actor.js';
import { KoinosError } from '../errors.js';

/** Looks up the display shape of principals (for DTOs). Unknown IDs are omitted from the map. */
export async function principalRefs(
  db: Db,
  workspaceId: string,
  ids: readonly string[],
): Promise<Map<string, PrincipalRef>> {
  const refs = new Map<string, PrincipalRef>();
  if (ids.length === 0) return refs;
  const rows = await db
    .selectFrom('principal as p')
    .leftJoin('principal as f', (j) =>
      j
        .onRef('f.id', '=', 'p.acts_for_principal_id')
        .onRef('f.workspace_id', '=', 'p.workspace_id'),
    )
    .select([
      'p.id',
      'p.kind',
      'p.display_name',
      'p.simulated',
      'f.id as for_id',
      'f.display_name as for_name',
    ])
    .where('p.workspace_id', '=', workspaceId)
    .where('p.id', 'in', [...new Set(ids)])
    .execute();
  for (const r of rows) {
    refs.set(r.id, {
      id: r.id,
      kind: PrincipalKind.parse(r.kind),
      displayName: r.display_name,
      simulated: r.simulated,
      actsFor: r.for_id && r.for_name ? { id: r.for_id, displayName: r.for_name } : null,
    });
  }
  return refs;
}

/** Loads the actor of an active principal, as a verified-identity layer (session, token) would. */
export async function loadActor(db: Db, principalId: string): Promise<Actor> {
  const row = await db
    .selectFrom('principal')
    .select(['id', 'workspace_id', 'kind', 'is_admin'])
    .where('id', '=', principalId)
    .where('status', '=', 'active')
    .executeTakeFirst();
  if (!row) throw new KoinosError('unauthenticated', 'Sign in to continue');
  return {
    principalId: row.id,
    realPrincipalId: row.id,
    workspaceId: row.workspace_id,
    kind: PrincipalKind.parse(row.kind),
    isAdmin: row.is_admin,
  };
}
