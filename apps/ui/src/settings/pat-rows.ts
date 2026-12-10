import type { PatDto } from '@koinos/contracts';

export type PatStatus = 'active' | 'expired' | 'revoked';

export interface PatRowView {
  id: string;
  name: string;
  /** "<agent> for <person>" from the server's `acts_for` (DN-5). */
  label: string;
  status: PatStatus;
  /** Only an active token can be revoked; decided from server fields only. */
  canRevoke: boolean;
  lastUsed: string;
  expires: string;
}

/** What a token row shows. `now` only decides "expired" from the server's `expiresAt`. */
export function patRowView(pat: PatDto, now: Date): PatRowView {
  const status: PatStatus = pat.revokedAt
    ? 'revoked'
    : Date.parse(pat.expiresAt) <= now.getTime()
      ? 'expired'
      : 'active';
  return {
    id: pat.id,
    name: pat.name,
    label: pat.agent.actsFor
      ? `${pat.agent.displayName} for ${pat.agent.actsFor.displayName}`
      : pat.agent.displayName,
    status,
    canRevoke: status === 'active',
    lastUsed: pat.lastUsedAt ? `Last used ${pat.lastUsedAt.slice(0, 10)}` : 'Never used',
    expires: `${status === 'expired' ? 'Expired' : 'Expires'} ${pat.expiresAt.slice(0, 10)}`,
  };
}

/** A secret exists only in component state: one created token, never in a query cache or URL. */
export type OnceToken =
  { kind: 'shown'; token: string; mcpUrl: string } | { kind: 'replayed'; mcpUrl: string };

export function onceTokenOf(result: { token?: string; mcpUrl: string }): OnceToken {
  return result.token
    ? { kind: 'shown', token: result.token, mcpUrl: result.mcpUrl }
    : { kind: 'replayed', mcpUrl: result.mcpUrl };
}

export const REPLAY_MESSAGE =
  'This token was already created and its secret is not kept. Create a new token.';
