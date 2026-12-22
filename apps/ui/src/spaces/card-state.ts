import type { SpaceProposalDto } from '@koinos/contracts';

export type SpaceVerb = 'approve' | 'decline';

export interface CardState {
  /** Buttons come from the server's `viewerCan`, only while the proposal waits. */
  buttons: SpaceVerb[];
  waiting: string | null;
  fellBack: string | null;
}

/** What a proposal card shows: its buttons, the waiting line and the fell-back note (D25). */
export function cardState(p: SpaceProposalDto): CardState {
  const open = p.state === 'proposed';
  const buttons: SpaceVerb[] = open
    ? [
        ...(p.viewerCan.approve ? (['approve'] as const) : []),
        ...(p.viewerCan.decline ? (['decline'] as const) : []),
      ]
    : [];
  return {
    buttons,
    waiting: open
      ? p.house.isNew
        ? 'Waiting for someone who can create Houses'
        : `Waiting for someone who can create rooms in ${p.house.name}`
      : null,
    fellBack:
      open && p.fellBack
        ? `(the setting allows agents, but ${p.actingFor.displayName} cannot create these)`
        : null,
  };
}
