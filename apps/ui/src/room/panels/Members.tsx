import type { RoomAccess, RoomRole } from '@koinos/contracts';
import { useState } from 'react';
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
  if (!room.data || !session.data) return <p className="p-3 text-sm text-gray-500">Loading…</p>;

  const myHouse = houses.data?.find((h) => h.id === room.data.houseId);
  const view = memberRows(room.data, {
    id: session.data.actor.id,
    isHouseAdmin: Boolean(myHouse?.myGrant?.isAdmin),
  });
  const present = new Set(view.rows.map((r) => r.principalId));
  // Only holders of a House grant, and the House's agents, can join a room (ruling 5).
  const candidates = [
    ...(house.data?.grants.map((g) => g.principal) ?? []),
    ...(house.data?.agents ?? []),
  ].filter((p) => !present.has(p.id));
  const error = setMember.error ?? remove.error;

  return (
    <div className="p-3 text-sm">
      <ul className="flex flex-col gap-2">
        {view.rows.map((row) => {
          const member = room.data.members.find((m) => m.principal.id === row.principalId);
          const who = member ? attribute(member.principal) : { name: row.name, labels: [] };
          return (
            <li
              key={row.principalId}
              data-testid="member-row"
              className="rounded border border-gray-200 p-2"
            >
              <div>
                {who.name} {who.labels.map((l) => `· ${l}`).join(' ')}
                {row.isLead && <span className="ml-2 text-xs">Lead</span>}
                {row.viaHouse && <span className="ml-2 text-xs text-gray-600">via House</span>}
              </div>
              <div className="text-xs text-gray-600">
                {row.accessLabel}
                {row.roles.length > 0 ? ` · ${row.roles.join(', ')}` : ''}
              </div>
              {row.canEdit && member && (
                <div className="mt-1 flex flex-wrap items-center gap-2">
                  {!row.accessFixed && (
                    <select
                      aria-label={`Access for ${row.name}`}
                      className="rounded border border-gray-300 p-0.5"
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
                    </select>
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
              {row.canRemove && (
                <button
                  type="button"
                  className="mt-1 underline disabled:opacity-50"
                  disabled={remove.isPending}
                  onClick={() => remove.mutate(row.principalId)}
                >
                  Remove {row.name}
                </button>
              )}
            </li>
          );
        })}
      </ul>
      {view.canAdd && (
        <div className="mt-3 flex items-center gap-2">
          <select
            aria-label="Add member"
            className="rounded border border-gray-300 p-1"
            value={adding}
            onChange={(e) => setAdding(e.target.value)}
          >
            <option value="">Add member…</option>
            {candidates.map((p) => (
              <option key={p.id} value={p.id}>
                {p.displayName}
              </option>
            ))}
          </select>
          <button
            type="button"
            disabled={!adding || setMember.isPending}
            className="rounded bg-gray-900 px-3 py-1 text-white disabled:opacity-50"
            onClick={() =>
              setMember.mutate(
                { principalId: adding, access: 'direct', roles: [] },
                { onSuccess: () => setAdding('') },
              )
            }
          >
            Add
          </button>
        </div>
      )}
      {error && (
        <p role="alert" className="mt-2 text-red-700">
          {error.message}
        </p>
      )}
    </div>
  );
}
