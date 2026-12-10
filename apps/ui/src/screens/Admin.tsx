import { useState } from 'react';
import type { FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router';
import { HouseGrants } from '../admin/HouseGrants.js';
import { InviteForm } from '../admin/InviteForm.js';
import { DemoTab } from '../admin/DemoTab.js';
import { OpsTab } from '../admin/OpsTab.js';
import { OnceLinkDialog } from '../admin/OnceLinkDialog.js';
import { closeLink, noLink, showLink, type OnceLinkState } from '../admin/once-link.js';
import {
  useCreateHouse,
  useCreateInvitation,
  useHouse,
  useHouses,
  useInvitations,
  usePrincipals,
  useRevokeInvitation,
} from '../api/places.js';
import { useSession } from '../api/queries.js';
import { attribute } from '../lib/attribution.js';
import { demoTabVisible } from '../lib/persona.js';
import { NotFound } from './NotFound.js';

function ResetLinkForm() {
  const principals = usePrincipals();
  const create = useCreateInvitation();
  const [targetId, setTargetId] = useState('');
  const [link, setLink] = useState<OnceLinkState>(noLink);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    create.mutate(
      { kind: 'password_reset', targetPrincipalId: targetId, roomIds: [] },
      { onSuccess: (out) => setLink(showLink('Reset link', out.link)) },
    );
  };
  return (
    <form onSubmit={submit} className="flex flex-wrap items-end gap-2 text-sm">
      <label className="flex flex-col gap-1">
        Reset password for
        <select
          className="rounded border border-gray-300 p-1"
          value={targetId}
          onChange={(e) => setTargetId(e.target.value)}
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
      <button
        type="submit"
        disabled={!targetId || create.isPending}
        className="rounded bg-gray-900 px-3 py-1 text-white disabled:opacity-50"
      >
        Create reset link
      </button>
      {create.isError && (
        <p role="alert" className="w-full text-red-700">
          {create.error.message}
        </p>
      )}
      <div className="w-full">
        <OnceLinkDialog state={link} onClose={() => setLink(closeLink(link))} />
      </div>
    </form>
  );
}

function PeopleTab() {
  const principals = usePrincipals();
  const invitations = useInvitations();
  const revoke = useRevokeInvitation();
  return (
    <div className="flex flex-col gap-5">
      <div>
        <h2 className="mb-2 font-medium">People and agents</h2>
        <ul className="text-sm" data-testid="principal-list">
          {principals.data?.map((p) => {
            const who = attribute(p);
            return (
              <li key={p.id}>
                {who.name} {who.labels.map((l) => `· ${l}`).join(' ')}
              </li>
            );
          })}
        </ul>
      </div>
      <div>
        <h2 className="mb-2 font-medium">Invite</h2>
        <InviteForm />
      </div>
      <div>
        <h2 className="mb-2 font-medium">Password reset</h2>
        <ResetLinkForm />
      </div>
      <div>
        <h2 className="mb-2 font-medium">Invitations</h2>
        {invitations.data?.length === 0 && <p className="text-sm text-gray-600">None.</p>}
        <ul className="flex flex-col gap-1 text-sm">
          {invitations.data?.map((i) => (
            <li key={i.id} data-testid="invitation-row">
              {i.kind === 'password_reset' ? 'Password reset' : 'Member'}
              {i.email ? ` · ${i.email}` : ''} · {i.state}
              {i.state === 'pending' && (
                <button
                  type="button"
                  className="ml-2 underline disabled:opacity-50"
                  disabled={revoke.isPending}
                  onClick={() => revoke.mutate(i.id)}
                >
                  Revoke
                </button>
              )}
            </li>
          ))}
        </ul>
        {revoke.isError && (
          <p role="alert" className="text-sm text-red-700">
            {revoke.error.message}
          </p>
        )}
      </div>
    </div>
  );
}

function HouseRow({ id, name }: { id: string; name: string }) {
  const [open, setOpen] = useState(false);
  const house = useHouse(open ? id : '');
  return (
    <li className="rounded border border-gray-200 p-2 text-sm" data-testid="admin-house">
      <Link to={`/houses/${id}`} className="font-medium underline">
        {name}
      </Link>
      <button type="button" className="ml-3 underline" onClick={() => setOpen(!open)}>
        {open ? 'Hide grants' : 'Grants'}
      </button>
      {open && house.data && (
        <div className="mt-2">
          <HouseGrants house={house.data} />
        </div>
      )}
    </li>
  );
}

function HousesTab() {
  const houses = useHouses();
  const create = useCreateHouse();
  const [name, setName] = useState('');
  const submit = (event: FormEvent) => {
    event.preventDefault();
    create.mutate(name, { onSuccess: () => setName('') });
  };
  return (
    <div className="flex flex-col gap-4">
      <form onSubmit={submit} className="flex items-end gap-2 text-sm">
        <label className="flex flex-col gap-1">
          House name
          <input
            required
            className="rounded border border-gray-300 p-1"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <button
          type="submit"
          disabled={create.isPending}
          className="rounded bg-gray-900 px-3 py-1 text-white disabled:opacity-50"
        >
          Create House
        </button>
      </form>
      {create.isError && (
        <p role="alert" className="text-sm text-red-700">
          {create.error.message}
        </p>
      )}
      <ul className="flex flex-col gap-2">
        {houses.data?.map((h) => (
          <HouseRow key={h.id} id={h.id} name={h.name} />
        ))}
      </ul>
    </div>
  );
}

const TABS = [
  { id: 'people', title: 'People' },
  { id: 'houses', title: 'Houses' },
  { id: 'ops', title: 'Ops' },
] as const;

/** Admin (10 §2): tabs `people`, `houses`, `ops` (S4) and `demo` (S13c, only from the server's demo flags). */
export function Admin() {
  const session = useSession();
  const [params] = useSearchParams();
  if (session.data && !session.data.isAdmin) return <NotFound />;
  const showDemo = session.data ? demoTabVisible(session.data) : false;
  const tabs = showDemo ? [...TABS, { id: 'demo', title: 'Demo' }] : TABS;
  const wanted = params.get('tab');
  const tab =
    wanted === 'houses' || wanted === 'ops' || (wanted === 'demo' && showDemo) ? wanted : 'people';
  return (
    <section className="p-4">
      <h1 className="mb-3 text-lg font-semibold">Admin</h1>
      <div role="tablist" className="mb-4 flex gap-4 border-b border-gray-200 text-sm">
        {tabs.map((t) => (
          <Link
            key={t.id}
            role="tab"
            aria-selected={tab === t.id}
            to={`/admin?tab=${t.id}`}
            className={tab === t.id ? 'font-semibold' : ''}
          >
            {t.title}
          </Link>
        ))}
      </div>
      {tab === 'people' && <PeopleTab />}
      {tab === 'houses' && <HousesTab />}
      {tab === 'ops' && <OpsTab />}
      {tab === 'demo' && <DemoTab />}
    </section>
  );
}
