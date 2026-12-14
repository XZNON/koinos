import type { RoomAccess, RoomMemberDto, RoomRole } from '@koinos/contracts';
import { useId, useState, type ReactNode } from 'react';
import { Badge, Button, Select } from '../../ui/index.js';
import type { MemberRow } from './member-rows.js';
import { ROLE_INFO, roleLabel } from './role-labels.js';

export const ROLES: RoomRole[] = [
  'publisher',
  'editor',
  'backup_reviewer',
  'disclosure_owner',
  'decision_authority',
  'override_stale',
];

/**
 * Access and roles of one member as badges; the lead opens "Edit roles" to change them. The server
 * stays the authority: the control shows only when `row.canEdit` (derived from the lead, 10 section 2).
 */
export function MemberRoles({
  row,
  member,
  pending,
  onChange,
  trailing,
}: {
  row: MemberRow;
  member: RoomMemberDto | undefined;
  pending: boolean;
  onChange: (change: { access: RoomAccess; roles: RoomRole[] }) => void;
  /** Sits at the end of the badge row, on the same line as Edit roles. */
  trailing?: ReactNode;
}) {
  const [editing, setEditing] = useState(false);
  const panelId = useId();
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-1.5">
        <Badge tone={row.accessLabel === 'Direct' ? 'info' : 'neutral'}>{row.accessLabel}</Badge>
        {row.roles.length === 0 ? (
          <span className="text-xs text-ink-muted">No roles</span>
        ) : (
          row.roles.map((role) => (
            <Badge key={role} tone="accent">
              {roleLabel(role)}
            </Badge>
          ))
        )}
        {row.canEdit && member && (
          <Button
            size="sm"
            variant="ghost"
            aria-expanded={editing}
            aria-controls={panelId}
            aria-label={`Edit roles for ${row.name}`}
            onClick={() => setEditing(!editing)}
          >
            Edit roles
          </Button>
        )}
        {trailing && <span className="ml-auto flex items-center">{trailing}</span>}
      </div>
      {editing && row.canEdit && member && (
        <div id={panelId} className="flex flex-col gap-2 border-t border-line pt-2">
          {!row.accessFixed && (
            <Select
              dense
              aria-label={`Access for ${row.name}`}
              value={member.access}
              onChange={(e) => onChange({ access: e.target.value as RoomAccess, roles: row.roles })}
            >
              <option value="direct">Direct</option>
              <option value="ask_only">Ask only</option>
            </Select>
          )}
          {ROLES.map((role) => (
            <label key={role} className="flex items-start gap-2 text-xs">
              <input
                type="checkbox"
                className="mt-0.5"
                disabled={pending}
                checked={row.roles.includes(role)}
                onChange={(e) =>
                  onChange({
                    access: member.access,
                    roles: e.target.checked
                      ? [...row.roles, role]
                      : row.roles.filter((r) => r !== role),
                  })
                }
              />
              <span>
                <span className="font-medium text-ink-strong">{ROLE_INFO[role].label}</span>
                <span className="block text-ink-muted">{ROLE_INFO[role].description}</span>
              </span>
            </label>
          ))}
        </div>
      )}
    </div>
  );
}
