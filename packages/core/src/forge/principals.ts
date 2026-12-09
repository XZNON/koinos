import { PrincipalKind } from '@koinos/contracts';
import type { Db } from '@koinos/db';
import { withTx } from '@koinos/db';
import type { Actor } from '../authz/actor.js';
import { KoinosError } from '../errors.js';
import { createHome } from '../places/homes.js';

/** Returns the person's display name from the provider, or null when it cannot be read. */
export type FetchDisplayName = () => Promise<string | null>;

async function findActor(db: Db, workspaceId: string, accountId: string): Promise<Actor | null> {
  const row = await db
    .selectFrom('principal')
    .select(['id', 'kind', 'is_admin', 'status'])
    .where('workspace_id', '=', workspaceId)
    .where('atlassian_account_id', '=', accountId)
    .executeTakeFirst();
  if (!row) return null;
  if (row.status !== 'active') throw new KoinosError('unauthenticated', 'Sign in to continue');
  return {
    principalId: row.id,
    realPrincipalId: row.id,
    workspaceId,
    kind: PrincipalKind.parse(row.kind),
    isAdmin: row.is_admin,
  };
}

/**
 * The principal of an Atlassian account in a Forge workspace (09 §2.2 step 3). An unknown account
 * gets a principal and Home. The provider is asked for the display name before the transaction
 * (INV-23). Without a name nothing is created: 503 `connector_unavailable`, never an invented
 * name (ruling 14). Inside the transaction the workspace row is locked, so concurrent firsts
 * serialize and exactly the first person becomes admin (DN-10).
 */
export async function resolveForgePrincipal(
  db: Db,
  input: { workspaceId: string; accountId: string; fetchDisplayName: FetchDisplayName },
): Promise<Actor> {
  const existing = await findActor(db, input.workspaceId, input.accountId);
  if (existing) return existing;

  const displayName = await input.fetchDisplayName();
  if (!displayName) {
    throw new KoinosError(
      'connector_unavailable',
      'Jira did not answer; try again',
      undefined,
      503,
    );
  }

  return withTx(db, async (tx) => {
    await tx
      .selectFrom('workspace')
      .select('id')
      .where('id', '=', input.workspaceId)
      .forUpdate()
      .executeTakeFirstOrThrow();
    const again = await tx
      .selectFrom('principal')
      .select(['id', 'kind', 'is_admin'])
      .where('workspace_id', '=', input.workspaceId)
      .where('atlassian_account_id', '=', input.accountId)
      .executeTakeFirst();
    if (again) {
      return {
        principalId: again.id,
        realPrincipalId: again.id,
        workspaceId: input.workspaceId,
        kind: PrincipalKind.parse(again.kind),
        isAdmin: again.is_admin,
      };
    }
    const others = await tx
      .selectFrom('principal')
      .select('id')
      .where('workspace_id', '=', input.workspaceId)
      .where('kind', '=', 'user')
      .where('simulated', '=', false)
      .limit(1)
      .executeTakeFirst();
    const isAdmin = !others;
    const p = await tx
      .insertInto('principal')
      .values({
        workspace_id: input.workspaceId,
        kind: 'user',
        display_name: displayName,
        is_admin: isAdmin,
        atlassian_account_id: input.accountId,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    await createHome(tx, { workspaceId: input.workspaceId, ownerPrincipalId: p.id });
    return {
      principalId: p.id,
      realPrincipalId: p.id,
      workspaceId: input.workspaceId,
      kind: 'user' as const,
      isAdmin,
    };
  });
}
