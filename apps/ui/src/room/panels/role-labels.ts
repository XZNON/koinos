import type { RoomRole } from '@koinos/contracts';

/** Room roles in plain words, from 01 (Role, Publisher, Disclosure owner, Hold) and 05 (Hold). */
export const ROLE_INFO: Record<RoomRole, { label: string; description: string }> = {
  publisher: { label: 'Publisher', description: 'Approves and confirms external sends.' },
  editor: { label: 'Editor', description: 'Can pause a send with an editorial hold.' },
  backup_reviewer: {
    label: 'Backup reviewer',
    description: "Can clear someone else's editorial hold, with a reason.",
  },
  disclosure_owner: {
    label: 'Disclosure owner',
    description: "Releases this room's content to another room or an external target.",
  },
  decision_authority: { label: 'Decision authority', description: 'Approves decisions.' },
  override_stale: {
    label: 'Override stale',
    description: 'Can clear a stale hold, with a reason.',
  },
};

export function roleLabel(role: RoomRole): string {
  return ROLE_INFO[role].label;
}
