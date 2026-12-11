import { PrincipalKind, type PrincipalRef } from '@koinos/contracts';
import type { Db } from '@koinos/db';
import type { Actor } from '../authz/actor.js';
import { authorizeRoom } from '../authz/load.js';
import { listRoomReaders } from '../authz/readers.js';
import { KoinosError } from '../errors.js';

/** The helpers among `ids` (scope `task`, D24): their creator's name and whether they are retired. */
async function helperInfo(
  db: Db,
  workspaceId: string,
  ids: readonly string[],
): Promise<Map<string, NonNullable<PrincipalRef['helper']>>> {
  const out = new Map<string, NonNullable<PrincipalRef['helper']>>();
  if (ids.length === 0) return out;
  const rows = await db
    .selectFrom('agent_definition as d')
    .leftJoin('principal as c', 'c.id', 'd.created_by')
    .select(['d.principal_id', 'd.status', 'd.created_by', 'c.display_name as by_name'])
    .where('d.workspace_id', '=', workspaceId)
    .where('d.scope', '=', 'task')
    .where('d.principal_id', 'in', [...ids])
    .orderBy('d.version')
    .execute();
  for (const r of rows) {
    out.set(r.principal_id, {
      by: r.created_by && r.by_name ? { id: r.created_by, displayName: r.by_name } : null,
      retired: r.status === 'retired',
    });
  }
  return out;
}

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
  const helpers = await helperInfo(
    db,
    workspaceId,
    rows.filter((r) => r.kind === 'agent').map((r) => r.id),
  );
  for (const r of rows) {
    const helper = helpers.get(r.id);
    refs.set(r.id, {
      id: r.id,
      kind: PrincipalKind.parse(r.kind),
      displayName: r.display_name,
      simulated: r.simulated,
      actsFor: r.for_id && r.for_name ? { id: r.for_id, displayName: r.for_name } : null,
      ...(helper ? { helper } : {}),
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

/**
 * `GET /principals`: people and agents the actor can see (ruling 6). `system` principals are never
 * listed. With `roomId`, the room's readers after `room.read`. Otherwise a workspace admin sees
 * every principal; others see themselves and principals sharing a House grant or a direct room.
 */
export async function listPrincipals(
  db: Db,
  actor: Actor,
  query: { q?: string | undefined; roomId?: string | undefined } = {},
): Promise<PrincipalRef[]> {
  const needle = query.q?.toLowerCase();
  let ids: string[];
  if (query.roomId) {
    await authorizeRoom(db, actor, query.roomId, 'room.read');
    ids = await listRoomReaders(db, actor.workspaceId, query.roomId);
  } else {
    let q = db
      .selectFrom('principal as p')
      .select('p.id')
      .where('p.workspace_id', '=', actor.workspaceId)
      .where('p.status', '=', 'active');
    if (!actor.isAdmin) {
      q = q.where((eb) =>
        eb.or([
          eb('p.id', '=', actor.principalId),
          eb.exists(
            eb
              .selectFrom('house_grant as g1')
              .innerJoin('house_grant as g2', 'g2.house_id', 'g1.house_id')
              .select('g1.house_id')
              .whereRef('g1.principal_id', '=', 'p.id')
              .where('g2.principal_id', '=', actor.principalId),
          ),
          eb.exists(
            eb
              .selectFrom('room_member as m1')
              .innerJoin('room_member as m2', 'm2.room_id', 'm1.room_id')
              .select('m1.room_id')
              .whereRef('m1.principal_id', '=', 'p.id')
              .where('m2.principal_id', '=', actor.principalId)
              .where('m2.access', '=', 'direct'),
          ),
        ]),
      );
    }
    ids = (await q.limit(1000).execute()).map((r) => r.id);
  }
  const refs = await principalRefs(db, actor.workspaceId, ids);
  return [...refs.values()]
    .filter((p) => p.kind !== 'system')
    .filter((p) => !needle || p.displayName.toLowerCase().includes(needle))
    .sort((a, b) => a.displayName.localeCompare(b.displayName))
    .slice(0, 200);
}
