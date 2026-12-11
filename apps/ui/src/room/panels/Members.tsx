import type { RoomAccess, RoomRole } from '@koinos/contracts';
import { useState } from 'react';
import { AgentsList } from '../../agents/AgentsList.js';
import { isNotFound } from '../../api/client.js';
import {
  useHouse,
  useHouses,
  useRemoveMember,
  useRoomDetail,
  useSetMember,
} from '../../api/places.js';
import { useSession } from '../../api/queries.js';
import { attribute } from '../../lib/attribution.js';
import { Avatar, Badge, Button, Card, Select } from '../../ui/index.js';
import { memberRows } from './member-rows.js';

const ROLES: RoomRole[] = [
  'publisher',
  'editor',
  'backup_reviewer',
  'disclosure_owner',
  'decision_authority',
  'override_stale',
];

/** Room · members (10 §2): the lead adds members and sets access and roles. */
export function Members({ roomId }: { roomId: string }) {
  const session = useSession();
  const room = useRoomDetail(roomId);
  const houses = useHouses();
  const house = useHouse(room.data?.houseId ?? '');
  const setMember = useSetMember(roomId);
  const remove = useRemoveMember(roomId);
  const [adding, setAdding] = useState('');

  if (isNotFound(room.error)) return <p className="p-3 text-sm">Not found or no access</p>;
  if (!room.data || !session.data) return <p className="p-3 text-sm text-ink-muted">Loading…</p>;

  const myHouse = houses.data?.find((h) => h.id === room.data.houseId);
  const view = memberRows(room.data, {
    id: session.data.actor.id,
    isHouseAdmin: Boolean(myHouse?.myGrant?.isAdmin),
  });
  const present = new Set(view.rows.map((r) => r.principalId));
  // Only holders of a House grant, and the House's agents, can join a room (ruling 5).
  const candidates = [
    ...(house.data?.grants.map((g) => g.principal) ?? []),
    ...(house.data?.agents.map((a) => a.principal) ?? []),
  ].filter((p) => !present.has(p.id));
  const error = setMember.error ?? remove.error;

  return (
    <div className="p-3 text-sm">
      <ul className="flex flex-col gap-2">
        {view.rows.map((row) => {
          const member = room.data.members.find((m) => m.principal.id === row.principalId);
          const who = member ? attribute(member.principal) : { name: row.name, labels: [] };
          return (
            <li key={row.principalId} data-testid="member-row">
              <Card className="flex flex-col gap-2 p-3">
                <div className="flex items-start gap-2">
                  <Avatar
                    name={who.name}
                    kind={
                      row.kind === 'user' ? 'person' : row.kind === 'system' ? 'system' : 'agent'
                    }
                    size={28}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-medium text-ink-strong">{who.name}</span>
                      {who.labels.map((l) => (
                        <Badge key={l}>{l}</Badge>
                      ))}
                      {row.isLead && <Badge tone="accent">Lead</Badge>}
                      {row.viaHouse && <Badge>via House</Badge>}
                    </div>
                    <div className="text-xs text-ink-muted">
                      {row.accessLabel}
                      {row.roles.length > 0 ? ` · ${row.roles.join(', ')}` : ''}
                    </div>
                  </div>
                  {row.canRemove && (
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={remove.isPending}
                      onClick={() => remove.mutate(row.principalId)}
                    >
                      Remove {row.name}
                    </Button>
                  )}
                </div>
                {row.canEdit && member && (
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-line pt-2">
                    {!row.accessFixed && (
                      <Select
                        dense
                        aria-label={`Access for ${row.name}`}
                        value={member.access}
                        onChange={(e) =>
                          setMember.mutate({
                            principalId: row.principalId,
                            access: e.target.value as RoomAccess,
                            roles: row.roles,
                          })
                        }
                      >
                        <option value="direct">Direct</option>
                        <option value="ask_only">Ask only</option>
                      </Select>
                    )}
                    {ROLES.map((role) => (
                      <label key={role} className="flex items-center gap-1 text-xs">
                        <input
                          type="checkbox"
                          checked={row.roles.includes(role)}
                          onChange={(e) =>
                            setMember.mutate({
                              principalId: row.principalId,
                              access: member.access,
                              roles: e.target.checked
                                ? [...row.roles, role]
                                : row.roles.filter((r) => r !== role),
                            })
                          }
                        />
                        {role}
                      </label>
                    ))}
                  </div>
                )}
              </Card>
            </li>
          );
        })}
      </ul>
      {view.canAdd && (
        <div className="mt-3 flex items-center gap-2">
          <Select
            aria-label="Add member"
            value={adding}
            onChange={(e) => setAdding(e.target.value)}
          >
            <option value="">Add member…</option>
            {candidates.map((p) => (
              <option key={p.id} value={p.id}>
                {p.displayName}
              </option>
            ))}
          </Select>
          <Button
            variant="primary"
            disabled={!adding || setMember.isPending}
            onClick={() =>
              setMember.mutate(
                { principalId: adding, access: 'direct', roles: [] },
                { onSuccess: () => setAdding('') },
              )
            }
          >
            Add
          </Button>
        </div>
      )}
      {error && (
        <p role="alert" className="mt-2 text-danger-ink">
          {error.message}
        </p>
      )}
      <AgentsList roomId={roomId} />
    </div>
  );
}
