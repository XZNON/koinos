import { useState } from 'react';
import type { FormEvent } from 'react';
import { Link, useParams } from 'react-router';
import { HouseGrants } from '../admin/HouseGrants.js';
import { InviteForm } from '../admin/InviteForm.js';
import { isNotFound } from '../api/client.js';
import { useCreateRoom, useHouse } from '../api/places.js';
import { useSession } from '../api/queries.js';
import { attribute } from '../lib/attribution.js';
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
    <form onSubmit={submit} className="flex flex-wrap items-end gap-2 text-sm">
      <label className="flex flex-col gap-1">
        Room name
        <input
          required
          className="rounded border border-gray-300 p-1"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
      </label>
      <label className="flex items-center gap-1">
        <input
          type="checkbox"
          checked={isPrivate || !canShared}
          disabled={!canShared}
          onChange={(e) => setIsPrivate(e.target.checked)}
        />
        Private room
      </label>
      <button
        type="submit"
        disabled={create.isPending}
        className="rounded bg-gray-900 px-3 py-1 text-white disabled:opacity-50"
      >
        Create room
      </button>
      {create.isError && (
        <p role="alert" className="w-full text-red-700">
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
  if (house.isPending) return <p className="p-6 text-sm text-gray-500">Loading…</p>;
  if (house.isError)
    return <p className="p-6 text-sm text-red-700">Could not load this House. Reload to retry.</p>;

  const data = house.data;
  const canCreate = data.myGrant !== null; // any `full` or `explicit` grant may create (ruling 4)
  const isHouseAdmin = Boolean(data.myGrant?.isAdmin) || Boolean(session.data?.isAdmin);

  return (
    <section className="flex flex-col gap-5 p-4">
      <h1 className="text-lg font-semibold">{data.name}</h1>

      {data.decisionHeads.length > 0 && (
        <div>
          <h2 className="mb-2 font-medium">Decisions</h2>
          <ul className="flex flex-col gap-1 text-sm">
            {data.decisionHeads.map((d) => (
              <li key={d.decisionId} data-testid="house-decision">
                <Link to={`/rooms/${d.roomId}?panel=decisions`} className="underline">
                  {d.key}
                </Link>{' '}
                v{d.revNo}: {d.value}
              </li>
            ))}
          </ul>
        </div>
      )}

      <div>
        <h2 className="mb-2 font-medium">Rooms</h2>
        {data.rooms.length === 0 ? (
          <p className="text-sm text-gray-600">No rooms yet.</p>
        ) : (
          <ul className="flex flex-col gap-1 text-sm">
            {data.rooms.map((room) => (
              <li key={room.id} data-testid="house-room">
                {room.access === 'direct' ? (
                  <Link to={`/rooms/${room.id}`} className="underline">
                    {room.name}
                  </Link>
                ) : (
                  <span>{room.name}</span>
                )}
                <span className="ml-2 text-xs text-gray-600">
                  {room.access === 'direct' ? room.kind : 'ask only'}
                </span>
              </li>
            ))}
          </ul>
        )}
        {canCreate && (
          <div className="mt-3">
            <CreateRoomForm
              houseId={data.id}
              canShared={data.myGrant?.level === 'full' || isHouseAdmin}
            />
          </div>
        )}
      </div>

      <div>
        <h2 className="mb-2 font-medium">Agents</h2>
        {data.agents.length === 0 ? (
          <p className="text-sm text-gray-600">No agents in this House.</p>
        ) : (
          <ul className="text-sm">
            {data.agents.map((a) => {
              const who = attribute(a);
              return (
                <li key={a.id}>
                  {who.name} {who.labels.map((l) => `· ${l}`).join(' ')}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {isHouseAdmin && (
        <>
          <div>
            <h2 className="mb-2 font-medium">Members and grants</h2>
            <HouseGrants house={data} />
          </div>
          <div>
            <h2 className="mb-2 font-medium">Invite a member</h2>
            <InviteForm houseId={data.id} />
          </div>
        </>
      )}
    </section>
  );
}
