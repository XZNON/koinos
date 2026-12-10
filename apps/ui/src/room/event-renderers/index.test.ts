import type { EventDto } from '@koinos/contracts';
import { describe, expect, it } from 'vitest';
import { EVENT_RENDERERS, renderEvent } from './index.js';

const event = (kind: string, payload: Record<string, unknown> = {}): EventDto =>
  ({ seq: 1, kind, subjectKind: 'action', subjectId: 'a1', payload }) as unknown as EventDto;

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
  it('returns null for kinds without a renderer', () => {
    expect(renderEvent(event('message.created'), 'r1')).toBeNull();
  });
});
