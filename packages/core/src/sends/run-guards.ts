import type { Db, Tx } from '@koinos/db';
import type { Actor } from '../authz/actor.js';
import { KoinosError } from '../errors.js';
import type { RunAuth } from '../runs/token.js';

/** A run writing through an MCP tool: the run's token decides who acts and where (INV-05, INV-07). */
export interface RunWrite {
  auth: RunAuth;
  /** The tool being called; it must be in the run's grant. */
  tool: 'save_draft' | 'propose_send';
}

/** The agent as an actor: never an admin, never a real person (INV-12). */
export function agentActor(auth: RunAuth): Actor {
  return {
    principalId: auth.agentPrincipalId,
    realPrincipalId: auth.agentPrincipalId,
    workspaceId: auth.workspaceId,
    kind: 'agent',
    isAdmin: false,
  };
}

/**
 * Pre-receipt check for a run: the tool is in the grant, the run is not read-only (INV-10) and the
 * room is the run's audience room. Any other room is `not_found`, as if it did not exist (INV-04).
 */
export function authorizeRunRoom(roomId: string, run: RunWrite): void {
  if (run.auth.readOnly || !run.auth.toolGrant.includes(run.tool)) {
    throw new KoinosError('forbidden', 'This tool is not available to this run');
  }
  if (roomId !== run.auth.audienceRoomId) throw new KoinosError('not_found', 'Not found');
}

/**
 * Inside the write transaction: the run is still live and the control generation it started with
 * is still current (INV-22). Locks the run and the room `FOR SHARE`, so a control change waits for
 * this write and a write after it fails `stale_generation`.
 */
export async function assertRunGeneration(tx: Tx, auth: RunAuth, roomId: string): Promise<void> {
  const run = await tx
    .selectFrom('run')
    .select(['state', 'token_revoked_at', 'control_generation', 'read_only', 'task_id'])
    .where('id', '=', auth.runId)
    .forShare()
    .executeTakeFirst();
  if (
    !run ||
    run.token_revoked_at ||
    !['starting', 'running', 'paused_provider'].includes(run.state)
  ) {
    throw new KoinosError('unauthenticated', 'The run has ended');
  }
  if (run.read_only) throw new KoinosError('forbidden', 'This run is read-only');
  const room = await tx
    .selectFrom('room')
    .select('control_generation')
    .where('id', '=', roomId)
    .where('workspace_id', '=', auth.workspaceId)
    .forShare()
    .executeTakeFirst();
  if (!room) throw new KoinosError('not_found', 'Not found');
  const task = run.task_id
    ? await tx
        .selectFrom('task')
        .select('control_generation')
        .where('id', '=', run.task_id)
        .executeTakeFirst()
    : undefined;
  const current = run.task_id ? task?.control_generation : room.control_generation;
  if (run.control_generation !== current) {
    throw new KoinosError('stale_generation', 'The control changed hands during this run');
  }
}

/** The decision revisions and publications compiled into the run's context (07 effective sources). */
export async function loadRunManifest(
  db: Db | Tx,
  auth: RunAuth,
): Promise<{ decisionRevisionIds: string[]; publicationIds: string[] }> {
  const row = await db
    .selectFrom('manifest')
    .select(['decision_revision_ids', 'publication_ids'])
    .where('run_id', '=', auth.runId)
    .where('workspace_id', '=', auth.workspaceId)
    .executeTakeFirst();
  return {
    decisionRevisionIds: row?.decision_revision_ids ?? [],
    publicationIds: row?.publication_ids ?? [],
  };
}
