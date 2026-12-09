import type { HouseLevel, RoomAccess, RoomKind } from '@koinos/contracts';
import { KoinosError } from '../errors.js';
import type { Actor } from './actor.js';
import {
  decideOp,
  type GrantFact,
  type HouseOpName,
  type RoomOpName,
  type Verdict,
  type WorkspaceOpName,
} from './access.js';

export type RoomOp = RoomOpName;
export type HouseOp = HouseOpName;
export type WorkspaceOp = WorkspaceOpName;

/**
 * What `check` needs to know about a room, loaded by `loadRoomResource` with the actor's row and
 * grant. Fields after `membership` are optional so a bare `{kind, roomId, workspaceId, membership}`
 * keeps its S0 meaning: an ordinary room where only the row counts.
 */
export interface RoomResource {
  kind: 'room';
  roomId: string;
  workspaceId: string;
  /** The actor's `room_member` access, or null when the actor has no row. */
  membership: RoomAccess | null;
  roomKind?: RoomKind;
  ownerPrincipalId?: string | null;
  leadPrincipalId?: string | null;
  /** `acts_for_principal_id` of the actor, for the Home rule. */
  actorActsFor?: string | null;
  /** The actor's grant in the room's House. */
  grant?: GrantFact | null;
  /** For `room.members.remove`: whose row is removed. */
  targetPrincipalId?: string;
}

export interface HouseResource {
  kind: 'house';
  houseId: string;
  workspaceId: string;
  /** The actor's grant in this House. */
  grant: GrantFact | null;
}

export interface WorkspaceResource {
  kind: 'workspace';
  workspaceId: string;
}

export type Resource = RoomResource | HouseResource | WorkspaceResource;

export type { HouseLevel };

const notFound = (): KoinosError => new KoinosError('not_found', 'Not found');

function raise(verdict: Verdict, op: string): void {
  if (verdict === 'allow') return;
  if (verdict === 'not_found') throw notFound();
  if (op === 'room.post') {
    throw new KoinosError('forbidden', 'You can ask agents in this room but not post');
  }
  throw new KoinosError('forbidden', 'You do not have permission to do this');
}

/**
 * Throws a `KoinosError` unless `actor` may perform `op` on `resource` (INV-02, INV-03). Visibility
 * is decided first: another workspace or no access is `not_found`, so existence is never revealed;
 * a visible resource without the needed role is `forbidden`. The rules are pure, in `access.ts`.
 */
export function check(actor: Actor, op: RoomOp, resource: RoomResource): void;
export function check(actor: Actor, op: HouseOp, resource: HouseResource): void;
export function check(actor: Actor, op: WorkspaceOp, resource: WorkspaceResource): void;
export function check(actor: Actor, op: string, resource: Resource): void {
  const base = { workspaceId: resource.workspaceId, principalWorkspaceId: actor.workspaceId };
  switch (resource.kind) {
    case 'room':
      raise(
        decideOp(op as RoomOp, {
          kind: 'room',
          ...base,
          principalId: actor.principalId,
          principalActsFor: resource.actorActsFor ?? null,
          roomKind: resource.roomKind ?? 'room',
          ownerPrincipalId: resource.ownerPrincipalId ?? null,
          leadPrincipalId: resource.leadPrincipalId ?? null,
          membership: resource.membership,
          grant: resource.grant ?? null,
          ...(resource.targetPrincipalId ? { targetPrincipalId: resource.targetPrincipalId } : {}),
        }),
        op,
      );
      return;
    case 'house':
      raise(
        decideOp(op as HouseOp, {
          kind: 'house',
          ...base,
          isWorkspaceAdmin: actor.isAdmin,
          grant: resource.grant,
        }),
        op,
      );
      return;
    case 'workspace':
      raise(
        decideOp(op as WorkspaceOp, {
          kind: 'workspace',
          ...base,
          isWorkspaceAdmin: actor.isAdmin,
        }),
        op,
      );
      return;
  }
}
