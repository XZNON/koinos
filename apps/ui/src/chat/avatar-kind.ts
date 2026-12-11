import type { PrincipalRef } from '@koinos/contracts';
import type { AvatarKind } from '../ui/index.js';

/** Which avatar a principal gets: people round, agents (own or external) and the system squared. */
export function avatarKind(principal: Pick<PrincipalRef, 'kind'>): AvatarKind {
  if (principal.kind === 'system') return 'system';
  if (principal.kind === 'user') return 'person';
  return 'agent';
}
