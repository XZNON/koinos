import type { PrincipalKind } from '@koinos/contracts';

/**
 * Who acts, taken from verified identity (a session, a token) and never from a request body or an
 * event. `realPrincipalId` differs from `principalId` only when a persona acts in demo mode.
 */
export interface Actor {
  principalId: string;
  realPrincipalId: string;
  workspaceId: string;
  kind: PrincipalKind;
  isAdmin: boolean;
}
