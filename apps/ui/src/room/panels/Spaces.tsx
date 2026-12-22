import type { PrincipalRef, SpaceProposalDto } from '@koinos/contracts';
import { LayoutGrid } from 'lucide-react';
import { Link } from 'react-router';
import { isNotFound } from '../../api/client.js';
import { useDecideSpaceProposal, useSpaceProposals } from '../../api/spaces.js';
import { cardState } from '../../spaces/card-state.js';
import { Badge, Button, EmptyState, Panel } from '../../ui/index.js';

const names = (list: readonly PrincipalRef[]): string =>
  list.map((p) => p.displayName).join(', ') || 'nobody else';

function Card({ p, roomId }: { p: SpaceProposalDto; roomId: string }) {
  const decide = useDecideSpaceProposal(roomId);
  const s = cardState(p);
  return (
    <Panel
      role="region"
      aria-label={`Proposal ${p.house.name || 'rooms'}`}
      data-testid="space-proposal"
      className="flex flex-col gap-2"
    >
      <p className="text-ink-strong">
        Proposed by {p.proposedBy.displayName} (Agent) for {p.actingFor.displayName}
      </p>
      <p>
        <Badge tone="neutral">{p.state}</Badge>{' '}
        {p.house.isNew ? `New House: ${p.house.name}` : `In House: ${p.house.name}`}
        {p.house.isNew && ' (named people get an explicit grant)'}
      </p>
      <ul className="flex flex-col gap-2">
        {p.rooms.map((r) => (
          <li key={r.name} className="rounded-control bg-surface-sunken p-2">
            <p className="font-semibold text-ink-strong">{r.name}</p>
            <p>{r.purpose}</p>
            <p className="text-xs text-ink-muted">
              People: {names(r.members)}. Lead: {r.lead?.displayName ?? 'the person who creates it'}
              . Agents: {names(r.agents)}. Written by {p.proposedBy.displayName}.
            </p>
          </li>
        ))}
      </ul>
      {s.waiting && <p className="text-xs text-ink-muted">{s.waiting}</p>}
      {s.fellBack && <p className="text-xs text-ink-muted">{s.fellBack}</p>}
      {p.state === 'approved' && p.createdRoomIds.length > 0 && (
        <ul className="flex flex-col gap-1 text-xs">
          {p.createdRoomIds.map((id, i) => (
            <li key={id}>
              <Link className="text-accent-ink underline" to={`/rooms/${id}`}>
                Open {p.rooms[i]?.name ?? 'room'}
              </Link>
            </li>
          ))}
        </ul>
      )}
      {s.buttons.length > 0 && (
        <div className="flex gap-2">
          {s.buttons.map((verb) => (
            <Button
              key={verb}
              size="sm"
              variant={verb === 'approve' ? 'primary' : 'secondary'}
              disabled={decide.isPending}
              onClick={() => decide.mutate({ id: p.id, verb })}
            >
              {verb === 'approve' ? 'Approve' : 'Decline'}
            </Button>
          ))}
        </div>
      )}
      {decide.isError && (
        <p role="alert" className="text-xs text-danger-ink">
          That did not go through. The proposal may have changed.
        </p>
      )}
    </Panel>
  );
}

/** Room · spaces (10 §2): House and rooms an agent proposed, to approve or decline. */
export function Spaces({ roomId }: { roomId: string }) {
  const proposals = useSpaceProposals(roomId);
  if (isNotFound(proposals.error)) return <p className="p-3 text-sm">Not found or no access</p>;
  if (!proposals.data) return <p className="p-3 text-sm text-ink-muted">Loading…</p>;
  return (
    <div className="flex flex-col gap-3 p-3 text-sm">
      {proposals.data.length === 0 && (
        <EmptyState icon={LayoutGrid} title="No space proposals yet." />
      )}
      {proposals.data.map((p) => (
        <Card key={p.id} p={p} roomId={roomId} />
      ))}
    </div>
  );
}
