import type { EventDto, PrincipalRef } from '@koinos/contracts';
import { describe, expect, it } from 'vitest';
import { EVENT_RENDERERS, renderEvent } from './index.js';

const event = (kind: string, payload: Record<string, unknown> = {}): EventDto =>
  ({ seq: 1, kind, subjectKind: 'action', subjectId: 'a1', payload }) as unknown as EventDto;

describe('handoff.state_changed accepted (10 §4.5)', () => {
  const accepted = (targetKind: string) =>
    event('handoff.state_changed', { to: 'accepted', targetKind, toPrincipalId: 'p1' });
  it('names the new lead when the viewer can read the name', () => {
    const names = new Map([['p1', 'Casey']]);
    expect(renderEvent(accepted('room'), 'r1', names)?.text).toBe('Casey now leads this room');
    expect(renderEvent(accepted('task'), 'r1', names)?.text).toBe('Casey now owns a task');
  });
  it('says only "Control changed" when the name is not readable', () => {
    expect(renderEvent(accepted('room'), 'r1', new Map())?.text).toBe('Control changed');
    expect(renderEvent(accepted('room'), 'r1')?.text).toBe('Control changed');
  });
});

describe('renderEvent', () => {
  it('has a renderer for the send events and links to the draft', () => {
    expect(Object.keys(EVENT_RENDERERS)).toEqual(
      expect.arrayContaining(['action.proposed', 'action.state_changed', 'approval.created']),
    );
    expect(renderEvent(event('action.proposed', { artifactId: 'x1' }), 'r1')).toEqual({
      text: 'A send was proposed',
      to: '/rooms/r1/artifacts/x1',
    });
  });
  it('describes a state change without draft text', () => {
    expect(renderEvent(event('action.state_changed', { to: 'unknown' }), 'r1')?.text).toBe(
      'A send has an unknown outcome',
    );
  });
  it('describes decision, hold and stale events by ids and states only', () => {
    expect(renderEvent(event('decision_revision.approved'), 'r1')).toEqual({
      text: 'A decision was approved',
      to: '/rooms/r1?panel=decisions',
    });
    expect(renderEvent(event('hold.placed', { actionId: 'a9', kind: 'stale' }), 'r1')).toEqual({
      text: 'A send was put on hold',
      to: '/actions/a9',
    });
    expect(renderEvent(event('artifact.marked_stale'), 'r1')?.text).toContain('stale');
    expect(renderEvent(event('publication.source_updated'), 'r1')?.text).toContain('updated');
  });
  it('returns null for kinds without a renderer', () => {
    expect(renderEvent(event('message.created'), 'r1')).toBeNull();
  });
});

const actor = (kind: string): PrincipalRef =>
  ({ id: 'a', kind, displayName: 'QA Agent', simulated: false, actsFor: null }) as PrincipalRef;
const reportedEvent = (kind = 'agent', payload: Record<string, unknown> = {}): EventDto =>
  ({
    seq: 3,
    kind: 'task.reported',
    subjectKind: 'task',
    subjectId: 't1',
    actor: actor(kind),
    payload: {
      title: 'Check the form',
      outcome: 'fail',
      summary: 'The submit button is hidden',
      ...payload,
    },
  }) as unknown as EventDto;

describe('task.reported result card', () => {
  it('is registered and links to the task', () => {
    expect(Object.keys(EVENT_RENDERERS)).toContain('task.reported');
    expect(renderEvent(reportedEvent(), 'r1')?.to).toBe('/tasks/t1');
  });
  it('labels the author as an agent and shows the finding', () => {
    expect(renderEvent(reportedEvent(), 'r1')?.text).toBe(
      'QA Agent (Agent) reported on "Check the form": fail. The submit button is hidden',
    );
  });
  it('labels an external agent, and does not label a person', () => {
    expect(renderEvent(reportedEvent('external_agent'), 'r1')?.text).toContain('(Agent, External)');
    expect(renderEvent(reportedEvent('user'), 'r1')?.text).toMatch(/^QA Agent reported on/);
  });
  it('omits the outcome when the report has none', () => {
    expect(renderEvent(reportedEvent('agent', { outcome: 'none' }), 'r1')?.text).toBe(
      'QA Agent (Agent) reported on "Check the form". The submit button is hidden',
    );
  });
  it('returns null for kinds without a renderer', () => {
    expect(renderEvent({ ...reportedEvent(), kind: 'message.created' }, 'r1')).toBeNull();
  });
  it('describes publication events by state only, linking to the releases panel', () => {
    for (const kind of [
      'publication.created',
      'publication.released',
      'publication.rejected',
      'publication.withdrawn',
      'publication.superseded',
      'publication.clearance_granted',
    ]) {
      const line = renderEvent(event(kind, { body: 'SECRET TEXT' }), 'r1');
      expect(line?.to).toBe('/rooms/r1?panel=releases');
      expect(line?.text).not.toContain('SECRET');
    }
  });
});

describe('space_proposal events (D25)', () => {
  it('say what happened without names or purposes and link to the spaces panel', () => {
    for (const [kind, payload] of [
      ['space_proposal.proposed', { proposalId: 'p1' }],
      ['space_proposal.approved', { proposalId: 'p1', via: 'approval' }],
      ['space_proposal.approved', { proposalId: 'p1', via: 'allow' }],
      ['space_proposal.declined', { proposalId: 'p1' }],
    ] as const) {
      const line = renderEvent(event(kind, payload), 'r1');
      expect(line?.to).toBe('/rooms/r1?panel=spaces');
      expect(line?.text).toMatch(/^(An agent|Proposed rooms|A room proposal)/);
    }
    expect(renderEvent(event('space_proposal.approved', { via: 'allow' }), 'r1')?.text).toBe(
      'An agent set up new rooms',
    );
  });

  it('room.created has a line only when a proposal made the room', () => {
    expect(renderEvent(event('room.created', {}), 'r1')).toBeNull();
    expect(renderEvent(event('room.created', { spaceProposalId: 'p1' }), 'r1')?.text).toBe(
      "This room was set up from an agent's proposal",
    );
  });
});
