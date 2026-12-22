import { ArrowUpRight, Hash, Lock } from 'lucide-react';
import { HouseRoster } from '../agents/HouseRoster.js';
import { useState } from 'react';
import type { FormEvent } from 'react';
import { Link, useParams } from 'react-router';
import { HouseGrants } from '../admin/HouseGrants.js';
import { InviteForm } from '../admin/InviteForm.js';
import { isNotFound } from '../api/client.js';
import { useCreateRoom, useHouse } from '../api/places.js';
import { KIND_BADGE } from '../room/kind-badge.js';
import { useSession } from '../api/queries.js';
import { InfoTip } from '../help/index.js';
import { Badge, Button, Card, Field, Input, Panel, SectionHeader } from '../ui/index.js';
import { NotFound } from './NotFound.js';

function CreateRoomForm({ houseId, canShared }: { houseId: string; canShared: boolean }) {
  const create = useCreateRoom(houseId);
  const [name, setName] = useState('');
  const [isPrivate, setIsPrivate] = useState(!canShared);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    create.mutate(
      { name, kind: isPrivate || !canShared ? 'private' : 'room' },
      { onSuccess: () => setName('') },
    );
  };
  return (
    <form onSubmit={submit} className="flex flex-wrap items-end gap-3 text-sm">
      <Field label="Room name" className="min-w-48 flex-1">
        <Input required value={name} onChange={(e) => setName(e.target.value)} />
      </Field>
      <label className="flex h-8 items-center gap-2 text-ink">
        <input
          type="checkbox"
          checked={isPrivate || !canShared}
          disabled={!canShared}
          onChange={(e) => setIsPrivate(e.target.checked)}
        />
        Private room
      </label>
      <Button type="submit" variant="primary" loading={create.isPending}>
        Create room
      </Button>
      {create.isError && (
        <p role="alert" className="w-full text-danger-ink">
          {create.error.message}
        </p>
      )}
    </form>
  );
}

/** House (10 §2): accessible rooms with kind and access mode; members and grants for admins. */
export function House() {
  const { houseId } = useParams();
  const session = useSession();
  const house = useHouse(houseId ?? '');

  if (!houseId || isNotFound(house.error)) return <NotFound />;
  if (house.isPending) return <p className="p-6 text-sm text-ink-muted">Loading…</p>;
  if (house.isError)
    return (
      <p className="p-6 text-sm text-danger-ink">Could not load this House. Reload to retry.</p>
    );

  const data = house.data;
  const canCreate = data.myGrant !== null; // any `full` or `explicit` grant may create (ruling 4)
  const isHouseAdmin = Boolean(data.myGrant?.isAdmin) || Boolean(session.data?.isAdmin);

  return (
    <section className="workspace-page mx-auto flex w-full max-w-4xl flex-col gap-6 p-6">
      <div className="flex items-center gap-2">
        <h1 className="page-title text-ink-strong">{data.name}</h1>
        <InfoTip screen="this House" topic="house">
          A House is a project or group: members with grants, rooms, shared decisions and an agent
          roster. A full grant covers every non-private room of the House, including rooms created
          later.
        </InfoTip>
      </div>

      {data.decisionHeads.length > 0 && (
        <div className="flex flex-col gap-2">
          <SectionHeader title="Decisions" />
          <Card>
            <ul className="divide-y divide-line text-sm">
              {data.decisionHeads.map((d) => (
                <li key={d.decisionId} data-testid="house-decision" className="px-3 py-2 text-ink">
                  <Link
                    to={`/rooms/${d.roomId}?panel=decisions`}
                    className="font-medium text-accent-ink underline"
                  >
                    {d.key}
                  </Link>{' '}
                  v{d.revNo}: {d.value}
                </li>
              ))}
            </ul>
          </Card>
        </div>
      )}

      <div className="flex flex-col gap-3">
        <SectionHeader title="Rooms" />
        {data.rooms.length === 0 ? (
          <Card>
            <p className="p-4 text-sm text-ink-muted">No rooms yet.</p>
          </Card>
        ) : (
          <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {data.rooms.map((room) => (
              <li key={room.id} data-testid="house-room">
                <Card
                  interactive={room.access === 'direct'}
                  className="room-tile relative flex flex-col items-start gap-4 p-4 text-sm"
                >
                  <div className="flex w-full items-center justify-between">
                    <span className="room-mark">
                      {room.access === 'direct' && room.kind !== 'private' ? (
                        <Hash aria-hidden size={16} absoluteStrokeWidth />
                      ) : (
                        <Lock aria-hidden size={16} absoluteStrokeWidth />
                      )}
                    </span>
                    {room.access === 'direct' && (
                      <ArrowUpRight
                        className="text-ink-muted"
                        aria-hidden
                        size={16}
                        absoluteStrokeWidth
                      />
                    )}
                  </div>
                  {room.access === 'direct' ? (
                    <Link
                      to={`/rooms/${room.id}`}
                      className="max-w-full font-semibold text-ink-strong hover:text-accent-ink after:absolute after:inset-0 after:rounded-card"
                    >
                      {room.name}
                    </Link>
                  ) : (
                    <span className="max-w-full font-medium text-ink-muted">{room.name}</span>
                  )}
                  <Badge tone={room.access === 'direct' ? 'neutral' : 'warning'}>
                    {room.access !== 'direct' && (
                      <Lock aria-hidden size={12} strokeWidth={2} absoluteStrokeWidth />
                    )}
                    {room.access === 'direct' ? (KIND_BADGE[room.kind] ?? room.kind) : 'ask only'}
                  </Badge>
                </Card>
              </li>
            ))}
          </ul>
        )}
        {canCreate && (
          <Panel>
            <CreateRoomForm
              houseId={data.id}
              canShared={data.myGrant?.level === 'full' || isHouseAdmin}
            />
          </Panel>
        )}
      </div>

      <HouseRoster house={data} isHouseAdmin={isHouseAdmin} />

      {isHouseAdmin && (
        <>
          <div className="flex flex-col gap-3">
            <SectionHeader title="Members and grants" />
            <HouseGrants house={data} />
          </div>
          <div className="flex flex-col gap-3">
            <SectionHeader title="Invite a member" />
            <Panel>
              <InviteForm houseId={data.id} />
            </Panel>
          </div>
        </>
      )}
    </section>
  );
}
