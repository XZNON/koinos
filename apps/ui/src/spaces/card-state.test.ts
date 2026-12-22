import type { SpaceProposalDto } from '@koinos/contracts';
import { describe, expect, it } from 'vitest';
import { cardState } from './card-state.js';

const ref = (displayName: string) => ({
  id: displayName,
  kind: 'user',
  displayName,
  simulated: false,
  actsFor: null,
});
const card = (over: Partial<SpaceProposalDto> = {}): SpaceProposalDto =>
  ({
    state: 'proposed',
    fellBack: false,
    actingFor: ref('Asha'),
    house: { id: 'h', name: 'Apollo', isNew: false },
    viewerCan: { approve: true, decline: true },
    ...over,
  }) as unknown as SpaceProposalDto;

describe('space proposal card state', () => {
  it('shows the buttons the server allows, only while proposed', () => {
    expect(cardState(card()).buttons).toEqual(['approve', 'decline']);
    expect(cardState(card({ viewerCan: { approve: false, decline: true } })).buttons).toEqual([
      'decline',
    ]);
    expect(cardState(card({ viewerCan: { approve: false, decline: false } })).buttons).toEqual([]);
    expect(cardState(card({ state: 'approved' })).buttons).toEqual([]);
    expect(cardState(card({ state: 'declined' })).waiting).toBeNull();
  });

  it('says who the proposal waits for', () => {
    expect(cardState(card()).waiting).toBe('Waiting for someone who can create rooms in Apollo');
    expect(cardState(card({ house: { id: null, name: 'New', isNew: true } })).waiting).toBe(
      'Waiting for someone who can create Houses',
    );
  });

  it('notes a fall back from allow', () => {
    expect(cardState(card({ fellBack: true })).fellBack).toBe(
      '(the setting allows agents, but Asha cannot create these)',
    );
    expect(cardState(card()).fellBack).toBeNull();
  });
});
