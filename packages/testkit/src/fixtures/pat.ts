import { createHash, randomBytes } from 'node:crypto';
import type { Db } from '@koinos/db';
import { memberWithHome, type MemberWithHome } from './member-with-home.js';

export interface PersonWithPat {
  person: MemberWithHome;
  /** The `external_agent` principal ("Claude Code for <person>"). */
  agentId: string;
  patId: string;
  /** The bearer secret, `kp_...`; only its SHA-256 is stored. */
  token: string;
}

/** A person with a personal access token and its external agent, by SQL (D23). */
export async function personWithPat(
  db: Db,
  options: { person?: MemberWithHome; agentName?: string; expiresAt?: Date } = {},
): Promise<PersonWithPat> {
  const person = options.person ?? (await memberWithHome(db));
  const suffix = randomBytes(4).toString('hex');
  const agent = await db
    .insertInto('principal')
    .values({
      workspace_id: person.workspaceId,
      kind: 'external_agent',
      display_name: options.agentName ?? `Claude Code ${suffix}`,
      acts_for_principal_id: person.principalId,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  const token = `kp_${randomBytes(32).toString('base64url')}`;
  const pat = await db
    .insertInto('personal_access_token')
    .values({
      workspace_id: person.workspaceId,
      user_principal_id: person.principalId,
      agent_principal_id: agent.id,
      name: 'laptop',
      token_hash: createHash('sha256').update(token).digest(),
      expires_at: options.expiresAt ?? new Date(Date.now() + 30 * 86_400_000),
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  return { person, agentId: agent.id, patId: pat.id, token };
}
