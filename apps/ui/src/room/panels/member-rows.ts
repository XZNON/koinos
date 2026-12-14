import type { RoomDto, RoomMemberDto, RoomRole } from '@koinos/contracts';

export interface MemberRow {
  principalId: string;
  name: string;
  kind: RoomMemberDto['principal']['kind'];
  accessLabel: string;
  roles: RoomRole[];
  /** Full-grant members are marked "via House" (10 §2, INV-03). */
  viaHouse: boolean;
  isLead: boolean;
  /** A full-grant row: roles can be set, access stays `direct` (ruling 2). */
  accessFixed: boolean;
  /** Lead-only actions; false for every row when the viewer is not the lead. */
  canEdit: boolean;
  canRemove: boolean;
}

export interface MemberPanelView {
  rows: MemberRow[];
  canAdd: boolean;
}

/**
 * Rows of the members panel. Only the lead edits access and roles; a House-admin or the member
 * themself may remove (06). A full-grant member's row cannot be narrowed (ruling 2), so it has
 * no edit action. The server stays the authority; this only hides what would be refused.
 */
export function memberRows(
  room: Pick<RoomDto, 'lead' | 'members' | 'kind'>,
  viewer: { id: string; isHouseAdmin: boolean },
): MemberPanelView {
  // A leadless shared room is managed by a House admin (ruling 18); private rooms stay leadless.
  const manages =
    room.lead?.id === viewer.id ||
    (room.lead === null &&
      viewer.isHouseAdmin &&
      (room.kind === 'room' || room.kind === 'workroom'));
  const canManage = room.kind !== 'home';
  const rows = room.members.map((m): MemberRow => {
    const isLead = room.lead?.id === m.principal.id;
    const viaHouse = m.via === 'house';
    const self = m.principal.id === viewer.id;
    return {
      principalId: m.principal.id,
      name: m.principal.displayName,
      kind: m.principal.kind,
      accessLabel: m.access === 'ask_only' ? 'Ask only' : 'Direct',
      roles: m.roles,
      viaHouse,
      isLead,
      accessFixed: viaHouse,
      canEdit: canManage && manages,
      canRemove: canManage && !isLead && !viaHouse && (manages || viewer.isHouseAdmin || self),
    };
  });
  return { rows, canAdd: canManage && manages };
}

/**
 * The rows listed as people. An agent is listed once, in the Agents section. While the room's
 * agents load, agent rows stay out of the people list from the start; if the query failed they
 * are listed after all.
 */
export function peopleRows(
  rows: MemberRow[],
  agents: { status: 'pending' | 'error' | 'success'; ids: ReadonlySet<string> },
): MemberRow[] {
  return rows.filter((r) =>
    agents.status === 'pending'
      ? r.kind !== 'agent' && r.kind !== 'external_agent'
      : !agents.ids.has(r.principalId),
  );
}
