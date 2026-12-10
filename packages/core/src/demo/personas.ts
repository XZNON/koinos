import type { PrincipalRef } from '@koinos/contracts';
import type { Db } from '@koinos/db';
import { principalRefs } from '../places/principals.js';

/** The active personas of a workspace, oldest first. The caller has passed `assertPersonaSwitch`. */
export async function listPersonas(db: Db, workspaceId: string): Promise<PrincipalRef[]> {
  const rows = await db
    .selectFrom('principal')
    .select('id')
    .where('workspace_id', '=', workspaceId)
    .where('simulated', '=', true)
    .where('status', '=', 'active')
    .orderBy('created_at')
    .orderBy('id')
    .execute();
  const refs = await principalRefs(
    db,
    workspaceId,
    rows.map((r) => r.id),
  );
  return rows.flatMap((r) => {
    const ref = refs.get(r.id);
    return ref ? [ref] : [];
  });
}
