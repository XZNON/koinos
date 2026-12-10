import { createHash, randomBytes } from 'node:crypto';
import type { Db } from '@koinos/db';

export const RUN_TOKEN_PREFIX = 'kr_';

/** A run token: `kr_` + 32 random bytes (base64url). Returned once to the supervisor, never stored. */
export function mintRunToken(): { token: string; hash: Buffer } {
  const token = `${RUN_TOKEN_PREFIX}${randomBytes(32).toString('base64url')}`;
  return { token, hash: hashRunToken(token) };
}

export function hashRunToken(token: string): Buffer {
  return createHash('sha256').update(token).digest();
}

/** What a bearer run token stands for; the bridge and the gateway authorize every call with it. */
export interface RunAuth {
  runId: string;
  workspaceId: string;
  agentPrincipalId: string;
  actingForPrincipalId: string;
  audienceRoomId: string;
  roomId: string;
  replyRequestId: string | null;
  taskId: string | null;
  attemptNo: number | null;
  readOnly: boolean;
  toolGrant: string[];
  controlGeneration: number | null;
  agentDefinitionId: string;
  state: string;
}

/**
 * Looks a bearer token up by its hash on every call (INV-30). A revoked token, or a run that is no
 * longer starting, running or paused, gives `null`: the caller answers 401 before anything else.
 */
export async function authenticateRunToken(db: Db, token: string): Promise<RunAuth | null> {
  if (!token.startsWith(RUN_TOKEN_PREFIX)) return null;
  const row = await db
    .selectFrom('run')
    .selectAll()
    .where('token_hash', '=', hashRunToken(token))
    .where('token_revoked_at', 'is', null)
    .where('state', 'in', ['starting', 'running', 'paused_provider'])
    .executeTakeFirst();
  if (!row) return null;
  return {
    runId: row.id,
    workspaceId: row.workspace_id,
    agentPrincipalId: row.agent_principal_id,
    actingForPrincipalId: row.acting_for_principal_id,
    audienceRoomId: row.audience_room_id,
    roomId: row.room_id,
    replyRequestId: row.reply_request_id,
    taskId: row.task_id,
    attemptNo: row.attempt_no,
    readOnly: row.read_only,
    toolGrant: row.tool_grant,
    controlGeneration: row.control_generation,
    agentDefinitionId: row.agent_definition_id,
    state: row.state,
  };
}
