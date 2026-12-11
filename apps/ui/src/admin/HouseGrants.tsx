import type { HouseDto, HouseLevel } from '@koinos/contracts';
import { useState } from 'react';
import type { FormEvent } from 'react';
import { usePrincipals, useSetGrant } from '../api/places.js';
import { attribute } from '../lib/attribution.js';
import { Badge, Button, Card, Field, Select } from '../ui/index.js';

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
    <div className="flex flex-col gap-3 text-sm">
      <Card className="overflow-x-auto overscroll-contain">
        <table className="w-full text-left" aria-label={`Grants of ${house.name}`}>
          <thead className="border-b border-line text-xs text-ink-muted">
            <tr>
              <th scope="col" className="px-3 py-2 font-medium">
                Member
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                Level
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                Role
              </th>
              <th scope="col" className="px-3 py-2" />
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {house.grants.map((g) => (
              <tr key={g.principal.id} data-testid="grant-row">
                <td className="px-3 py-2 font-medium text-ink-strong">
                  {attribute(g.principal).name}
                </td>
                <td className="px-3 py-2 text-ink">{g.level === 'full' ? 'Full' : 'Explicit'}</td>
                <td className="px-3 py-2">
                  {g.isAdmin ? <Badge tone="accent">House admin</Badge> : null}
                </td>
                <td className="px-3 py-2 text-right">
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      set.mutate({
                        principalId: g.principal.id,
                        level: g.level,
                        isAdmin: !g.isAdmin,
                      });
                    }}
                  >
                    {g.isAdmin ? 'Remove admin' : 'Make admin'}
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
      <form onSubmit={submit} className="flex flex-wrap items-end gap-3">
        <Field label="Person" className="min-w-40">
          <Select value={principalId} onChange={(e) => setPrincipalId(e.target.value)}>
            <option value="">Choose…</option>
            {principals.data
              ?.filter((p) => p.kind === 'user')
              .map((p) => (
                <option key={p.id} value={p.id}>
                  {p.displayName}
                </option>
              ))}
          </Select>
        </Field>
        <Field label="Level" className="min-w-32">
          <Select value={level} onChange={(e) => setLevel(e.target.value as HouseLevel)}>
            <option value="full">Full</option>
            <option value="explicit">Explicit</option>
          </Select>
        </Field>
        <label className="flex h-8 items-center gap-2 text-ink">
          <input type="checkbox" checked={isAdmin} onChange={(e) => setIsAdmin(e.target.checked)} />
          House admin
        </label>
        <Button type="submit" variant="primary" loading={set.isPending} disabled={!principalId}>
          Set grant
        </Button>
      </form>
      {set.isError && (
        <p role="alert" className="text-danger-ink">
          {set.error.message}
        </p>
      )}
    </div>
  );
}
