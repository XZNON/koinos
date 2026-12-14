export interface GateInput {
  /** A `useActAs` mutation is pending. */
  switching: boolean;
  /** The session query's state; `undefined` when it has none. */
  session:
    | { status: 'pending' | 'error' | 'success'; isInvalidated: boolean; actorId?: string }
    | undefined;
  /** The person who wrote the queued messages. */
  composerActorId: string;
}

/**
 * Whether a queued message may post now. Only a fresh, successful session naming the writer proves who
 * is acting: `post` then; `wait` while a switch runs or the session reloads (it settles by itself);
 * `stop` when the session failed or names someone else, so nothing posts as another person.
 */
export function postGate(input: GateInput): 'post' | 'wait' | 'stop' {
  const s = input.session;
  if (s?.status === 'error') return 'stop';
  if (input.switching || !s || s.status === 'pending' || s.isInvalidated) return 'wait';
  return s.actorId === input.composerActorId ? 'post' : 'stop';
}
