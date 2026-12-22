import type { HouseLevel, RoomAccess, RoomKind } from '@koinos/contracts';

/**
 * Pure access rules (INV-03), with no I/O. `load.ts` gathers the facts with one SQL query per
 * (principal, room or House); `check.ts` and `readers.ts` both decide through these functions so
 * `check(room.read)` and `listRoomReaders` cannot drift apart.
 */

export interface GrantFact {
  level: HouseLevel;
  isAdmin: boolean;
}

export interface RoomFacts {
  kind: 'room';
  workspaceId: string;
  principalWorkspaceId: string;
  principalId: string;
  /** `principal.acts_for_principal_id` of the asking principal (Home rule). */
  principalActsFor: string | null;
  roomKind: RoomKind;
  ownerPrincipalId: string | null;
  leadPrincipalId: string | null;
  /** The principal's `room_member.access`, null without a row. */
  membership: RoomAccess | null;
  /** The principal's grant in the room's House, null without one (or for a Home). */
  grant: GrantFact | null;
  /** Set for `room.members.remove`: the principal whose row is removed. */
  targetPrincipalId?: string;
}

export interface HouseFacts {
  kind: 'house';
  workspaceId: string;
  principalWorkspaceId: string;
  isWorkspaceAdmin: boolean;
  grant: GrantFact | null;
}

export interface WorkspaceFacts {
  kind: 'workspace';
  workspaceId: string;
  principalWorkspaceId: string;
  isWorkspaceAdmin: boolean;
}

export type Facts = RoomFacts | HouseFacts | WorkspaceFacts;

export type RoomOpName =
  | 'room.read'
  | 'room.ask'
  | 'room.post'
  | 'room.update'
  | 'room.members.set'
  | 'room.members.remove';
export type HouseOpName =
  | 'house.read'
  | 'house.grants.set'
  | 'room.create:room'
  | 'room.create:workroom'
  | 'room.create:private';
export type WorkspaceOpName =
  'house.create' | 'principal.list' | 'ops.read' | 'workspace.settings.set';
export type OpName = RoomOpName | HouseOpName | WorkspaceOpName;

export type Verdict = 'allow' | 'not_found' | 'forbidden';

export interface RoomAccessDecision {
  access: RoomAccess | null;
  /** Why the access holds: an explicit row, or a House `full` grant. */
  via: 'member' | 'house' | null;
}

const NONE: RoomAccessDecision = { access: null, via: null };

/**
 * Who may read a room.
 * - Another workspace: nothing.
 * - Home: only a principal with a row who is the owner or acts for the owner.
 * - Private: a row only; a grant never opens it.
 * - room, workroom: a `full` grant gives `direct` and wins over any row (ruling 2), else the row.
 * Organization membership (a workspace admin) never appears here: it grants nothing.
 */
export function decideRoomAccess(f: RoomFacts): RoomAccessDecision {
  if (f.workspaceId !== f.principalWorkspaceId) return NONE;
  const row: RoomAccessDecision = f.membership ? { access: f.membership, via: 'member' } : NONE;
  switch (f.roomKind) {
    case 'home': {
      const isOwner = f.ownerPrincipalId !== null && f.principalId === f.ownerPrincipalId;
      const actsForOwner = f.ownerPrincipalId !== null && f.principalActsFor === f.ownerPrincipalId;
      return isOwner || actsForOwner ? row : NONE;
    }
    case 'private':
      return row;
    case 'room':
    case 'workroom':
      if (f.grant?.level === 'full') {
        return { access: 'direct', via: f.membership ? 'member' : 'house' };
      }
      return row;
  }
}

function decideRoomOp(op: RoomOpName, f: RoomFacts): Verdict {
  const { access } = decideRoomAccess(f);
  // Anyone holding a row may leave, even with `ask_only` access (ruling 17); checked before the
  // direct-access gate. The lead is refused by the use case with `conflict`.
  if (
    op === 'room.members.remove' &&
    f.roomKind !== 'home' &&
    f.membership !== null &&
    f.targetPrincipalId === f.principalId
  ) {
    return 'allow';
  }
  if (access === null) return 'not_found';
  if (op === 'room.ask') return 'allow';
  if (op === 'room.post') return access === 'direct' ? 'allow' : 'forbidden';
  // Everything else needs the room to be readable first (ask_only reveals nothing, INV-04).
  if (access !== 'direct') return 'not_found';
  if (op === 'room.read') return 'allow';
  // A Home's members and settings never change.
  if (f.roomKind === 'home') return 'forbidden';
  const isLead = f.leadPrincipalId !== null && f.leadPrincipalId === f.principalId;
  if (op === 'room.members.remove') {
    const self = f.targetPrincipalId === f.principalId;
    return self || isLead || f.grant?.isAdmin === true ? 'allow' : 'forbidden';
  }
  // Ruling 18: while a shared room has no lead, a House admin with direct access manages it.
  const leadless =
    f.leadPrincipalId === null && f.roomKind !== 'private' && f.grant?.isAdmin === true;
  return isLead || leadless ? 'allow' : 'forbidden';
}

function decideHouseOp(op: HouseOpName, f: HouseFacts): Verdict {
  if (f.workspaceId !== f.principalWorkspaceId) return 'not_found';
  // Workspace admins see every House's metadata and grants, but no rooms (ruling 3).
  const visible = f.grant !== null || f.isWorkspaceAdmin;
  if (!visible) return 'not_found';
  switch (op) {
    case 'house.read':
      return 'allow';
    case 'house.grants.set':
      return f.isWorkspaceAdmin || f.grant?.isAdmin === true ? 'allow' : 'forbidden';
    case 'room.create:room':
    case 'room.create:workroom':
      return f.grant && (f.grant.level === 'full' || f.grant.isAdmin) ? 'allow' : 'forbidden';
    case 'room.create:private':
      return f.grant ? 'allow' : 'forbidden';
  }
}

function decideWorkspaceOp(op: WorkspaceOpName, f: WorkspaceFacts): Verdict {
  if (f.workspaceId !== f.principalWorkspaceId) return 'not_found';
  if (op === 'house.create' || op === 'ops.read' || op === 'workspace.settings.set') {
    return f.isWorkspaceAdmin ? 'allow' : 'forbidden';
  }
  return 'allow';
}

/** The one decision about an operation, from loaded facts. */
export function decideOp(op: OpName, facts: Facts): Verdict {
  switch (facts.kind) {
    case 'room':
      return decideRoomOp(op as RoomOpName, facts);
    case 'house':
      return decideHouseOp(op as HouseOpName, facts);
    case 'workspace':
      return decideWorkspaceOp(op as WorkspaceOpName, facts);
  }
}
