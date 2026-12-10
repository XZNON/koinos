import type { HouseDto, HouseLevel } from '@koinos/contracts';
import { useState } from 'react';
import type { FormEvent } from 'react';
import { usePrincipals, useSetGrant } from '../api/places.js';
import { attribute } from '../lib/attribution.js';

/** Members and grants of a House, and the form to set or change one (10 §2 House, Admin houses). */
export function HouseGrants({ house }: { house: HouseDto }) {
  const set = useSetGrant(house.id);
  const principals = usePrincipals();
  const [principalId, setPrincipalId] = useState('');
  const [level, setLevel] = useState<HouseLevel>('full');
  const [isAdmin, setIsAdmin] = useState(false);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (principalId) set.mutate({ principalId, level, isAdmin });
  };

  return (
    <div className="text-sm">
      <ul className="mb-3 flex flex-col gap-1" aria-label={`Grants of ${house.name}`}>
        {house.grants.map((g) => (
          <li key={g.principal.id} data-testid="grant-row">
            {attribute(g.principal).name} · {g.level === 'full' ? 'Full' : 'Explicit'}
            {g.isAdmin ? ' · House admin' : ''}
            <button
              type="button"
              className="ml-2 underline"
              onClick={() => {
                set.mutate({
                  principalId: g.principal.id,
                  level: g.level,
                  isAdmin: !g.isAdmin,
                });
              }}
            >
              {g.isAdmin ? 'Remove admin' : 'Make admin'}
            </button>
          </li>
        ))}
      </ul>
      <form onSubmit={submit} className="flex flex-wrap items-end gap-2">
        <label className="flex flex-col gap-1">
          Person
          <select
            className="rounded border border-gray-300 p-1"
            value={principalId}
            onChange={(e) => setPrincipalId(e.target.value)}
          >
            <option value="">Choose…</option>
            {principals.data
              ?.filter((p) => p.kind === 'user')
              .map((p) => (
                <option key={p.id} value={p.id}>
                  {p.displayName}
                </option>
              ))}
          </select>
        </label>
        <label className="flex flex-col gap-1">
          Level
          <select
            className="rounded border border-gray-300 p-1"
            value={level}
            onChange={(e) => setLevel(e.target.value as HouseLevel)}
          >
            <option value="full">Full</option>
            <option value="explicit">Explicit</option>
          </select>
        </label>
        <label className="flex items-center gap-1">
          <input type="checkbox" checked={isAdmin} onChange={(e) => setIsAdmin(e.target.checked)} />
          House admin
        </label>
        <button
          type="submit"
          disabled={set.isPending || !principalId}
          className="rounded bg-gray-900 px-3 py-1 text-white disabled:opacity-50"
        >
          Set grant
        </button>
      </form>
      {set.isError && (
        <p role="alert" className="mt-1 text-red-700">
          {set.error.message}
        </p>
      )}
    </div>
  );
}
