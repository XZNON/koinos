import type { Db, Tx } from '@koinos/db';
import { KoinosError } from '../errors.js';

export interface DemoAvailability {
  /** Personas can be listed, acted as and faults armed (INV-29). */
  personaSwitch: boolean;
  /** The Admin demo tab may offer setup (S13 ruling 2). */
  setup: boolean;
}

export interface DemoAccessInput {
  workspaceId: string;
  /** The signed-in person, never the persona. */
  realPrincipalId: string;
  /** `KOINOS_DEMO_MODE_ALLOWED`. */
  envAllowed: boolean;
}

async function realAdminAndWorkspace(
  db: Db | Tx,
  input: DemoAccessInput,
): Promise<{ demoMode: boolean } | null> {
  if (!input.envAllowed) return null;
  const row = await db
    .selectFrom('principal as p')
    .innerJoin('workspace as w', 'w.id', 'p.workspace_id')
    .select('w.demo_mode')
    .where('p.id', '=', input.realPrincipalId)
    .where('p.workspace_id', '=', input.workspaceId)
    .where('p.kind', '=', 'user')
    .where('p.simulated', '=', false)
    .where('p.status', '=', 'active')
    .where('p.is_admin', '=', true)
    .executeTakeFirst();
  return row ? { demoMode: row.demo_mode } : null;
}

/** What the signed-in person may do in demo mode: both flags and the real admin right (INV-29). */
export async function demoAvailability(
  db: Db | Tx,
  input: DemoAccessInput,
): Promise<DemoAvailability> {
  const real = await realAdminAndWorkspace(db, input);
  if (!real) return { personaSwitch: false, setup: false };
  if (real.demoMode) return { personaSwitch: true, setup: false };
  const house = await db
    .selectFrom('house')
    .select('id')
    .where('workspace_id', '=', input.workspaceId)
    .limit(1)
    .executeTakeFirst();
  return { personaSwitch: false, setup: house === undefined };
}

/** `404 not_found` unless both flags hold and the real person is an admin (INV-29). */
export async function assertPersonaSwitch(db: Db | Tx, input: DemoAccessInput): Promise<void> {
  const real = await realAdminAndWorkspace(db, input);
  if (!real?.demoMode) throw new KoinosError('not_found', 'Not found');
}

/**
 * Who may run demo setup (INV-29): env on, the signed-in person (never a persona) an active
 * non-simulated admin user of the workspace. Anything else is `not_found`. An already-demo or
 * non-empty workspace is a `conflict`, decided inside the setup transaction.
 */
export async function assertSetupCaller(
  db: Db | Tx,
  actor: { principalId: string; realPrincipalId: string; workspaceId: string },
  envAllowed: boolean,
): Promise<void> {
  if (actor.principalId !== actor.realPrincipalId) throw new KoinosError('not_found', 'Not found');
  const real = await realAdminAndWorkspace(db, {
    workspaceId: actor.workspaceId,
    realPrincipalId: actor.realPrincipalId,
    envAllowed,
  });
  if (!real) throw new KoinosError('not_found', 'Not found');
}

export interface PersonaTarget {
  principalId: string;
  kind: 'user';
  isAdmin: boolean;
}

/**
 * INV-29, re-checked on every request that acts as a persona: env on, `workspace.demo_mode`, the
 * real principal an active non-simulated admin user, the target an active simulated principal of
 * this workspace. Any failure is `not_found`.
 */
export async function assertPersonaTarget(
  db: Db | Tx,
  input: DemoAccessInput & { targetPrincipalId: string },
): Promise<PersonaTarget> {
  await assertPersonaSwitch(db, input);
  const target = await db
    .selectFrom('principal')
    .select(['id', 'is_admin'])
    .where('id', '=', input.targetPrincipalId)
    .where('workspace_id', '=', input.workspaceId)
    .where('kind', '=', 'user')
    .where('simulated', '=', true)
    .where('status', '=', 'active')
    .executeTakeFirst();
  if (!target) throw new KoinosError('not_found', 'Not found');
  return { principalId: target.id, kind: 'user', isAdmin: target.is_admin };
}
