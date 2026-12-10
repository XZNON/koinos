import type { Db } from '@koinos/db';
import { writeNotification } from '../notifications/write.js';

export interface LimitEscalation {
  workspaceId: string;
  roomId: string;
  /** Who is told (P1): the owner of the task that hit the limit. */
  ownerId: string;
  subjectKind: string;
  subjectId: string;
  /** The refused command's key; with the subject it makes the escalation idempotent. */
  commandKey: string;
  /** `delegation_depth`, or an INV-08 limit (S10). */
  kind?: string;
}

/**
 * Writes the P1 for a refused command in its own transaction (ruling 13 on #24), because a refusal
 * stores nothing in the command's transaction (06 Idempotency). Deduplicated on
 * `limit:<kind>:<subjectId>:<commandKey>`, so a retry of the same command adds nothing. Call it
 * before the command takes row locks, then throw `limit_exceeded`.
 */
export async function escalateLimit(db: Db, input: LimitEscalation): Promise<void> {
  const kind = input.kind ?? 'delegation_depth';
  await writeNotification(db, {
    workspaceId: input.workspaceId,
    principalId: input.ownerId,
    priority: 1,
    kind: `limit_exceeded.${kind}`,
    roomId: input.roomId,
    subjectKind: input.subjectKind,
    subjectId: input.subjectId,
    dedupeKey: `limit:${kind}:${input.subjectId}:${input.commandKey}`,
  });
}
