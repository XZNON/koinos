import { useState } from 'react';
import type { FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router';
import { HouseGrants } from '../admin/HouseGrants.js';
import { InviteForm } from '../admin/InviteForm.js';
import { AgentSpacesSetting } from '../admin/AgentSpacesSetting.js';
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
import { InfoTip } from '../help/index.js';
import { demoTabVisible } from '../lib/persona.js';
import {
  Avatar,
  Button,
  Card,
  Field,
  Input,
  Panel,
  Select,
  SectionHeader,
  Badge,
  tabClass,
  tabListClass,
  type Tone,
} from '../ui/index.js';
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
    <form onSubmit={submit} className="flex flex-wrap items-end gap-3 text-sm">
      <Field label="Reset password for" className="min-w-56">
        <Select value={targetId} onChange={(e) => setTargetId(e.target.value)}>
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
      <Button type="submit" variant="primary" loading={create.isPending} disabled={!targetId}>
        Create reset link
      </Button>
      {create.isError && (
        <p role="alert" className="w-full text-danger-ink">
          {create.error.message}
        </p>
      )}
      <div className="w-full">
        <OnceLinkDialog state={link} onClose={() => setLink(closeLink(link))} />
      </div>
    </form>
  );
}

const STATE_TONE: Record<string, Tone> = { pending: 'info', accepted: 'success' };

function PeopleTab() {
  const principals = usePrincipals();
  const invitations = useInvitations();
  const revoke = useRevokeInvitation();
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <div className="flex flex-col gap-2">
        <SectionHeader title="People and agents" />
        <Card>
          <ul className="divide-y divide-line text-sm" data-testid="principal-list">
            {principals.data?.map((p) => {
              const who = attribute(p);
              return (
                <li key={p.id} className="flex items-center gap-2 px-3 py-2 text-ink-strong">
                  <Avatar
                    name={who.name}
                    id={p.id}
                    kind={p.kind === 'user' ? 'person' : 'agent'}
                    size={24}
                  />
                  <span>
                    {who.name} {who.labels.map((l) => `· ${l}`).join(' ')}
                  </span>
                </li>
              );
            })}
          </ul>
        </Card>
      </div>
      <div className="flex flex-col gap-2">
        <SectionHeader title="Invite" />
        <Panel>
          <InviteForm />
        </Panel>
      </div>
      <div className="flex flex-col gap-2">
        <SectionHeader title="Password reset" />
        <Panel>
          <ResetLinkForm />
        </Panel>
      </div>
      <div className="flex flex-col gap-2">
        <SectionHeader title="Invitations" />
        {invitations.data?.length === 0 && <p className="text-sm text-ink-muted">None.</p>}
        <ul className="flex flex-col gap-2 text-sm">
          {invitations.data?.map((i) => (
            <li key={i.id} data-testid="invitation-row">
              <Card className="flex items-center justify-between gap-2 px-3 py-2 text-ink-strong">
                <span className="flex items-center gap-2">
                  <span>
                    {i.kind === 'password_reset' ? 'Password reset' : 'Member'}
                    {i.email ? ` · ${i.email}` : ''} ·
                  </span>
                  <Badge tone={STATE_TONE[i.state] ?? 'neutral'}>{i.state}</Badge>
                </span>
                {i.state === 'pending' && (
                  <Button size="sm" disabled={revoke.isPending} onClick={() => revoke.mutate(i.id)}>
                    Revoke
                  </Button>
                )}
              </Card>
            </li>
          ))}
        </ul>
        {revoke.isError && (
          <p role="alert" className="text-sm text-danger-ink">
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
    <li data-testid="admin-house">
      <Card className="p-3 text-sm">
        <div className="flex items-center justify-between gap-2">
          <Link to={`/houses/${id}`} className="font-medium text-accent-ink underline">
            {name}
          </Link>
          <Button size="sm" variant="ghost" onClick={() => setOpen(!open)}>
            {open ? 'Hide grants' : 'Grants'}
          </Button>
        </div>
        {open && house.data && (
          <div className="mt-3">
            <HouseGrants house={house.data} />
          </div>
        )}
      </Card>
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
    <div className="flex max-w-3xl flex-col gap-4">
      <AgentSpacesSetting />
      <Panel>
        <form onSubmit={submit} className="flex items-end gap-3 text-sm">
          <Field label="House name" className="min-w-56 flex-1">
            <Input required value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Button type="submit" variant="primary" loading={create.isPending}>
            Create House
          </Button>
        </form>
      </Panel>
      {create.isError && (
        <p role="alert" className="text-sm text-danger-ink">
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
    <section className="workspace-page mx-auto w-full max-w-4xl p-6">
      <div className="mb-3 flex items-center gap-2">
        <h1 className="page-title text-ink-strong">Admin</h1>
        <InfoTip screen="this screen" topic="overview">
          Here you manage the people and agents of this workspace, its Houses and invitations.
          Koinos works without any connector; Jira is the first connector.
        </InfoTip>
      </div>
      <div role="tablist" className={`${tabListClass} mb-5`}>
        {tabs.map((t) => (
          <Link
            key={t.id}
            role="tab"
            aria-selected={tab === t.id}
            to={`/admin?tab=${t.id}`}
            className={tabClass(tab === t.id)}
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
