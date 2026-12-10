import { WorkspaceOrigin, type SessionDto, type WorkspaceDto } from '@koinos/contracts';
import { KoinosError, demoAvailability, principalRefs, type Actor } from '@koinos/core';
import type { Db } from '@koinos/db';

/** Builds `SessionDto` for the signed-in account and the actor of its session. */
export async function buildSessionDto(
  db: Db,
  userAccountId: string | null,
  actor: Actor,
  demoModeAllowed: boolean,
): Promise<SessionDto> {
  const memberships = await db
    .selectFrom('principal as p')
    .innerJoin('workspace as w', 'w.id', 'p.workspace_id')
    .select(['w.id', 'w.name', 'w.origin', 'w.demo_mode'])
    // No account (a Forge person): the installation's own workspace only.
    .$if(userAccountId !== null, (q) => q.where('p.user_account_id', '=', userAccountId))
    .$if(userAccountId === null, (q) =>
      q.where('p.id', '=', actor.realPrincipalId).where('p.workspace_id', '=', actor.workspaceId),
    )
    .where('p.status', '=', 'active')
    .orderBy('w.created_at')
    .execute();
  const workspaces: WorkspaceDto[] = memberships.map((w) => ({
    id: w.id,
    name: w.name,
    origin: WorkspaceOrigin.parse(w.origin),
    demoMode: w.demo_mode,
  }));
  const workspace = workspaces.find((w) => w.id === actor.workspaceId);
  if (!workspace) throw new KoinosError('unauthenticated', 'Sign in to continue');

  const refs = await principalRefs(db, actor.workspaceId, [
    actor.principalId,
    actor.realPrincipalId,
  ]);
  const actorRef = refs.get(actor.principalId);
  const realRef = refs.get(actor.realPrincipalId);
  if (!actorRef || !realRef) throw new KoinosError('unauthenticated', 'Sign in to continue');

  const home = await db
    .selectFrom('room')
    .select('id')
    .where('workspace_id', '=', actor.workspaceId)
    .where('kind', '=', 'home')
    .where('owner_principal_id', '=', actor.principalId)
    .executeTakeFirst();
  if (!home) throw new KoinosError('internal', 'Home room is missing');

  const demo = await demoAvailability(db, {
    workspaceId: actor.workspaceId,
    realPrincipalId: actor.realPrincipalId,
    envAllowed: demoModeAllowed,
  });

  return {
    actor: actorRef,
    realPrincipal: realRef,
    workspace,
    isAdmin: actor.isAdmin,
    homeRoomId: home.id,
    workspaces,
    // Both follow the signed-in person, never the persona (INV-29).
    personaSwitchAvailable: demo.personaSwitch,
    demoSetupAvailable: demo.setup,
  };
}
