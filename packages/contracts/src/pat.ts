import { z } from 'zod';
import { CommandKey, IsoTimestamp, PrincipalRef, Uuid } from './common.js';

/** A personal access token as listed: metadata only, never the secret or its hash (06, D23). */
export const PatDto = z.object({
  id: Uuid,
  name: z.string(),
  agent: PrincipalRef,
  createdAt: IsoTimestamp,
  lastUsedAt: IsoTimestamp.nullable(),
  expiresAt: IsoTimestamp,
  revokedAt: IsoTimestamp.nullable(),
});
export type PatDto = z.infer<typeof PatDto>;

export const PatListDto = z.object({ items: z.array(PatDto) });
export type PatListDto = z.infer<typeof PatListDto>;

export const CreatePatBody = z
  .object({
    commandKey: CommandKey,
    name: z.string().trim().min(1).max(80),
    agentName: z.string().trim().min(1).max(80),
  })
  .strict();
export type CreatePatBody = z.infer<typeof CreatePatBody>;

/** 201: the one and only time the token is returned. */
export const CreatePatResult = z.object({ pat: PatDto, token: z.string(), mcpUrl: z.string() });
export type CreatePatResult = z.infer<typeof CreatePatResult>;

/** A replay returns the metadata without the secret (ruling 5 on #46). */
export const CreatePatReplay = z.object({ pat: PatDto, mcpUrl: z.string() });
export type CreatePatReplay = z.infer<typeof CreatePatReplay>;

/** Idempotency key of a mutating PAT tool (07): a fresh uuid per intended effect. */
export const PatCommandKey = z.string().min(8).max(100);

/** PAT `get` (07): the same shape as the run form; the refs differ. */
export const PatGetInput = z
  .object({
    ref: z.string().min(1).max(200),
    after: z.number().int().min(0).optional(),
    limit: z.number().int().min(1).max(200).optional(),
  })
  .strict();
export type PatGetInput = z.infer<typeof PatGetInput>;

export const PatReplyInput = z
  .object({
    command_key: PatCommandKey,
    room_id: Uuid,
    body: z.string().min(1).max(20_000),
    reply_to_id: Uuid.optional(),
    thread_root_id: Uuid.optional(),
  })
  .strict();
export type PatReplyInput = z.infer<typeof PatReplyInput>;

export const PAT_TOKEN_TTL_DAYS = 30;
