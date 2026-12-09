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
  const viewerIsLead = room.lead?.id === viewer.id;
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
      canEdit: canManage && viewerIsLead && !viaHouse,
      canRemove: canManage && !isLead && !viaHouse && (viewerIsLead || viewer.isHouseAdmin || self),
    };
  });
  return { rows, canAdd: canManage && viewerIsLead };
}
