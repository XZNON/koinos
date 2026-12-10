import {
  PAT_TOKEN_TTL_DAYS,
  type CreatePatBody,
  type CreatePatReplay,
  type CreatePatResult,
  type PatDto,
} from '@koinos/contracts';
import type { Db, Tx } from '@koinos/db';
import { sql } from 'kysely';
import type { Actor } from '../authz/actor.js';
import { runCommand, type CommandOutcome } from '../commands/receipts.js';
import { KoinosError } from '../errors.js';
import { appendEvent } from '../feed/append.js';
import { principalRefs } from '../places/principals.js';
import { mintPat } from './token.js';

export const CREATE_PAT_ROUTE_ID = 'POST /tokens';
export const REVOKE_PAT_ROUTE_ID = 'DELETE /tokens/:id';

interface PatRow {
  id: string;
  name: string;
  agent_principal_id: string;
  created_at: Date;
  last_used_at: Date | null;
  expires_at: Date;
  revoked_at: Date | null;
}

async function toDtos(db: Db | Tx, workspaceId: string, rows: PatRow[]): Promise<PatDto[]> {
  const refs = await principalRefs(
    db,
    workspaceId,
    rows.map((r) => r.agent_principal_id),
  );
  return rows.map((r) => {
    const agent = refs.get(r.agent_principal_id);
    if (!agent) throw new KoinosError('internal', 'Token agent is missing');
    return {
      id: r.id,
      name: r.name,
      agent,
      createdAt: r.created_at.toISOString(),
      lastUsedAt: r.last_used_at?.toISOString() ?? null,
      expiresAt: r.expires_at.toISOString(),
      revokedAt: r.revoked_at?.toISOString() ?? null,
    };
  });
}

/**
 * A token event goes to the person's own Home room (INV-23); the payload holds IDs only, never the
 * token or its hash. Only the Home owner reads that feed.
 */
async function appendPatEvent(
  tx: Tx,
  actor: Actor,
  kind: 'pat.created' | 'pat.revoked',
  patId: string,
  agentId: string,
): Promise<void> {
  const home = await tx
    .selectFrom('room')
    .select('id')
    .where('workspace_id', '=', actor.workspaceId)
    .where('kind', '=', 'home')
    .where('owner_principal_id', '=', actor.principalId)
    .executeTakeFirst();
  if (!home) throw new KoinosError('internal', 'Home room is missing');
  await appendEvent(tx, {
    workspaceId: actor.workspaceId,
    roomId: home.id,
    kind,
    subjectKind: 'pat',
    subjectId: patId,
    actorPrincipalId: actor.principalId,
    realPrincipalId: actor.realPrincipalId,
    payload: { patId, agentPrincipalId: agentId },
  });
}

const PAT_COLUMNS = [
  'id',
  'name',
  'agent_principal_id',
  'created_at',
  'last_used_at',
  'expires_at',
  'revoked_at',
] as const;

/** `GET /tokens`: the actor's own tokens, newest first. Never the secret or the hash. */
export async function listPats(db: Db, actor: Actor): Promise<PatDto[]> {
  const rows = await db
    .selectFrom('personal_access_token')
    .select(PAT_COLUMNS)
    .where('workspace_id', '=', actor.workspaceId)
    .where('user_principal_id', '=', actor.principalId)
    .orderBy('id', 'desc')
    .execute();
  return toDtos(db, actor.workspaceId, rows);
}

/**
 * `POST /tokens` (06): reuses the actor's `external_agent` named `agentName` (case-insensitive) or
 * creates it, then mints a token valid 30 days. A persona never creates one (demo mode): `forbidden`.
 * The receipt drops the token (ruling 5 on #46): a replay returns `{pat, mcpUrl}` only.
 */
export function createPat(
  db: Db,
  actor: Actor,
  body: CreatePatBody,
  opts: { mcpUrl: string; now?: Date },
): Promise<CommandOutcome<CreatePatResult | CreatePatReplay>> {
  const now = opts.now ?? new Date();
  return runCommand<CreatePatResult | CreatePatReplay>(
    db,
    {
      principalId: actor.principalId,
      commandKey: body.commandKey,
      routeId: CREATE_PAT_ROUTE_ID,
      authorize: () => {
        if (actor.kind !== 'user' || actor.realPrincipalId !== actor.principalId) {
          throw new KoinosError('forbidden', 'Only you can create a token for your own agent');
        }
        return Promise.resolve();
      },
      body: { name: body.name, agentName: body.agentName },
      stripForReceipt: (out) => ({ pat: out.pat, mcpUrl: out.mcpUrl }),
    },
    async (tx) => {
      await sql`INSERT INTO principal (workspace_id, kind, display_name, acts_for_principal_id)
        VALUES (${actor.workspaceId}, 'external_agent', ${body.agentName}, ${actor.principalId})
        ON CONFLICT DO NOTHING`.execute(tx);
      const agent = await tx
        .selectFrom('principal')
        .select('id')
        .where('workspace_id', '=', actor.workspaceId)
        .where('kind', '=', 'external_agent')
        .where('acts_for_principal_id', '=', actor.principalId)
        .where(sql<string>`lower(display_name)`, '=', body.agentName.toLowerCase())
        .where('status', '=', 'active')
        .executeTakeFirst();
      if (!agent) throw new KoinosError('conflict', 'That agent name is not available');
      const { token, hash } = mintPat();
      const row = await tx
        .insertInto('personal_access_token')
        .values({
          workspace_id: actor.workspaceId,
          user_principal_id: actor.principalId,
          agent_principal_id: agent.id,
          name: body.name,
          token_hash: hash,
          expires_at: new Date(now.getTime() + PAT_TOKEN_TTL_DAYS * 86_400_000),
        })
        .returning(PAT_COLUMNS)
        .executeTakeFirstOrThrow();
      const [pat] = await toDtos(tx, actor.workspaceId, [row]);
      if (!pat) throw new KoinosError('internal', 'Token was not stored');
      await appendPatEvent(tx, actor, 'pat.created', row.id, agent.id);
      return { status: 201, body: { pat, token, mcpUrl: opts.mcpUrl } };
    },
  );
}

/**
 * `DELETE /tokens/:id`: sets `revoked_at` (kept if already set). Another person's token is
 * `not_found`. Live external attempts are not ended; their lease expiry fences them (INV-21).
 */
export function revokePat(
  db: Db,
  actor: Actor,
  patId: string,
  commandKey: string,
): Promise<CommandOutcome<null>> {
  return runCommand<null>(
    db,
    {
      principalId: actor.principalId,
      commandKey,
      routeId: REVOKE_PAT_ROUTE_ID,
      authorize: async () => {},
      params: { id: patId },
    },
    async (tx) => {
      const row = await tx
        .selectFrom('personal_access_token')
        .select(['id', 'agent_principal_id', 'revoked_at'])
        .where('id', '=', patId)
        .where('workspace_id', '=', actor.workspaceId)
        .where('user_principal_id', '=', actor.principalId)
        .forUpdate()
        .executeTakeFirst();
      if (!row) throw new KoinosError('not_found', 'Not found');
      // Revoking twice (a new commandKey) changes nothing and writes no second event.
      if (!row.revoked_at) {
        await tx
          .updateTable('personal_access_token')
          .set({ revoked_at: sql<Date>`now()` })
          .where('id', '=', row.id)
          .execute();
        await appendPatEvent(tx, actor, 'pat.revoked', row.id, row.agent_principal_id);
      }
      return { status: 204, body: null };
    },
  );
}
