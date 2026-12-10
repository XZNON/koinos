import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { Db } from '@koinos/db';
import { sql } from 'kysely';
import { loadActor } from '../places/principals.js';
import type { Actor } from '../authz/actor.js';

export const PAT_PREFIX = 'kp_';
const LAST_USED_GRANULARITY_MS = 60_000;

/** `kp_` + 32 random bytes (256 bits, base64url). Returned once at creation; only the hash is stored (D23). */
export function mintPat(): { token: string; hash: Buffer } {
  const token = `${PAT_PREFIX}${randomBytes(32).toString('base64url')}`;
  return { token, hash: hashPat(token) };
}

export function hashPat(token: string): Buffer {
  return createHash('sha256').update(token).digest();
}

/**
 * What a verified PAT stands for. Two identities (D23): `agent` writes, `person` authorizes. Both are
 * read from the database, never from tool input (INV-01).
 */
export interface PatAuth {
  patId: string;
  workspaceId: string;
  /** The `external_agent` principal; the actor of every row a PAT call writes. */
  agent: Actor;
  /** The person the agent acts for; every authority check uses this actor. */
  person: Actor;
}

/**
 * Looks a bearer up by its SHA-256 on every call (07). `null` for an unknown, revoked or expired
 * token, or when the person or the agent is no longer active. The caller answers 401 before JSON-RPC.
 * `last_used_at` moves at most once a minute.
 */
export async function authenticatePat(db: Db, token: string, now: Date): Promise<PatAuth | null> {
  if (!token.startsWith(PAT_PREFIX)) return null;
  const hash = hashPat(token);
  const row = await db
    .selectFrom('personal_access_token')
    .select([
      'id',
      'workspace_id',
      'user_principal_id',
      'agent_principal_id',
      'token_hash',
      'last_used_at',
    ])
    .where('token_hash', '=', hash)
    .where('revoked_at', 'is', null)
    .where('expires_at', '>', now)
    .executeTakeFirst();
  if (!row) return null;
  const stored = Buffer.from(row.token_hash);
  if (stored.length !== hash.length || !timingSafeEqual(stored, hash)) return null;
  let person: Actor;
  let agent: Actor;
  try {
    person = await loadActor(db, row.user_principal_id);
    agent = await loadActor(db, row.agent_principal_id);
  } catch {
    return null;
  }
  if (person.kind !== 'user' || agent.kind !== 'external_agent') return null;
  if (person.workspaceId !== row.workspace_id || agent.workspaceId !== row.workspace_id)
    return null;
  if (!row.last_used_at || now.getTime() - row.last_used_at.getTime() >= LAST_USED_GRANULARITY_MS) {
    await db
      .updateTable('personal_access_token')
      .set({ last_used_at: now })
      .where('id', '=', row.id)
      .where((eb) =>
        eb.or([
          eb('last_used_at', 'is', null),
          eb('last_used_at', '<=', sql<Date>`${now}::timestamptz - interval '1 minute'`),
        ]),
      )
      .execute();
  }
  return { patId: row.id, workspaceId: row.workspace_id, agent, person };
}
