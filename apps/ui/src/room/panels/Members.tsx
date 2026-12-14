import { useState, type ReactNode } from 'react';
import { AgentsList } from '../../agents/AgentsList.js';
import { useRoomAgents } from '../../agents/api.js';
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
import { IdName } from '../../identity/index.js';
import { MemberRoles } from './MemberRoles.js';
import { memberRows, peopleRows } from './member-rows.js';

/** Room · members (10 §2): the lead adds members and sets access and roles. */
export function Members({ roomId }: { roomId: string }) {
  const session = useSession();
  const room = useRoomDetail(roomId);
  const houses = useHouses();
  const house = useHouse(room.data?.houseId ?? '');
  const roomAgents = useRoomAgents(roomId);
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
  // An agent is listed once: in the Agents section below, with its access and roles.
  const agentIds = new Set(roomAgents.data?.items.map((a) => a.principal.id) ?? []);
  const people = peopleRows(view.rows, { status: roomAgents.status, ids: agentIds });
  const rolesFor = (row: (typeof view.rows)[number], trailing?: ReactNode) => (
    <MemberRoles
      row={row}
      member={room.data.members.find((m) => m.principal.id === row.principalId)}
      pending={setMember.isPending}
      trailing={trailing}
      onChange={(change) => setMember.mutate({ principalId: row.principalId, ...change })}
    />
  );
  // Only holders of a House grant, and the House's agents, can join a room (ruling 5).
  const candidates = [
    ...(house.data?.grants.map((g) => g.principal) ?? []),
    ...(house.data?.agents.map((a) => a.principal) ?? []),
  ].filter((p) => !present.has(p.id));
  const error = setMember.error ?? remove.error;

  return (
    <div className="p-3 text-sm">
      <ul className="flex flex-col gap-2">
        {people.map((row) => {
          const member = room.data.members.find((m) => m.principal.id === row.principalId);
          const who = member ? attribute(member.principal) : { name: row.name, labels: [] };
          return (
            <li key={row.principalId} data-testid="member-row">
              <Card className="flex flex-col gap-2 p-3">
                <div className="flex items-start gap-2">
                  <Avatar
                    name={who.name}
                    id={row.principalId}
                    kind={
                      row.kind === 'user' ? 'person' : row.kind === 'system' ? 'system' : 'agent'
                    }
                    size={28}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <IdName id={row.principalId} kind={row.kind} tag className="font-medium">
                        {who.name}
                      </IdName>
                      {who.labels.map((l) => (
                        <Badge key={l}>{l}</Badge>
                      ))}
                      {row.isLead && <Badge tone="accent">Lead</Badge>}
                      {row.viaHouse && <Badge>via House</Badge>}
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
                <div className="pl-9">{rolesFor(row)}</div>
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
      <AgentsList
        roomId={roomId}
        membership={(id) => {
          const row = view.rows.find((r) => r.principalId === id);
          if (!row) return null;
          return (
            <div className="pl-9">
              {rolesFor(
                row,
                row.canRemove && (
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={remove.isPending}
                    onClick={() => remove.mutate(row.principalId)}
                  >
                    Remove {row.name}
                  </Button>
                ),
              )}
            </div>
          );
        }}
      />
    </div>
  );
}
