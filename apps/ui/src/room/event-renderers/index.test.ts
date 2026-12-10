import type { EventDto, PrincipalRef } from '@koinos/contracts';
import { describe, expect, it } from 'vitest';
import { EVENT_RENDERERS, renderEvent } from './index.js';

const actor = (kind: string): PrincipalRef =>
  ({ id: 'a', kind, displayName: 'QA Agent', simulated: false, actsFor: null }) as PrincipalRef;
const reported = (kind = 'agent', payload: Record<string, unknown> = {}): EventDto =>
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
    expect(renderEvent(reported(), 'r1')?.to).toBe('/tasks/t1');
  });
  it('labels the author as an agent and shows the finding', () => {
    expect(renderEvent(reported(), 'r1')?.text).toBe(
      'QA Agent (Agent) reported on "Check the form": fail. The submit button is hidden',
    );
  });
  it('labels an external agent, and does not label a person', () => {
    expect(renderEvent(reported('external_agent'), 'r1')?.text).toContain('(Agent, External)');
    expect(renderEvent(reported('user'), 'r1')?.text).toMatch(/^QA Agent reported on/);
  });
  it('omits the outcome when the report has none', () => {
    expect(renderEvent(reported('agent', { outcome: 'none' }), 'r1')?.text).toBe(
      'QA Agent (Agent) reported on "Check the form". The submit button is hidden',
    );
  });
  it('returns null for kinds without a renderer', () => {
    expect(renderEvent({ ...reported(), kind: 'message.created' } as EventDto, 'r1')).toBeNull();
  });
});
