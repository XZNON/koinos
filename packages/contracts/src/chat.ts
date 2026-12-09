import { z } from 'zod';
import { CommandKey, IsoTimestamp, PrincipalRef, Uuid, listOf } from './common.js';
import { EventDto, EventKind } from './events.js';
import { ReplyRequestState } from './states.js';

/** Most agents one message can address (router rule R2). */
export const MAX_ADDRESSED_AGENTS = 3;

/** Feed page limits (06 §Feed). */
export const FEED_DEFAULT_LIMIT = 100;
export const FEED_MAX_LIMIT = 500;
/** History page limits for `GET /rooms/:id/messages`. */
export const MESSAGES_DEFAULT_LIMIT = 50;
export const MESSAGES_MAX_LIMIT = 200;

export const MessageDto = z.object({
  id: Uuid,
  roomId: Uuid,
  /** Equals the `seq` of the message's `message.created` event. */
  seq: z.number().int().positive(),
  author: PrincipalRef,
  realPrincipalId: Uuid,
  threadRootId: Uuid.nullable(),
  replyToId: Uuid.nullable(),
  body: z.string(),
  addressedIds: z.array(Uuid).max(MAX_ADDRESSED_AGENTS),
  runId: Uuid.nullable(),
  publicationId: Uuid.nullable(),
  createdAt: IsoTimestamp,
});
export type MessageDto = z.infer<typeof MessageDto>;

/** `POST /rooms/:id/messages`. The author is the session principal; no author field is accepted. */
export const PostMessageBody = z.object({
  commandKey: CommandKey,
  body: z
    .string()
    .max(20_000)
    .refine((s) => s.trim().length > 0, 'body must not be empty'),
  replyToId: Uuid.optional(),
  threadRootId: Uuid.optional(),
  addressedIds: z.array(Uuid).max(MAX_ADDRESSED_AGENTS).default([]),
});
export type PostMessageBody = z.infer<typeof PostMessageBody>;

export const ReplyRequestDto = z.object({
  id: Uuid,
  roomId: Uuid,
  messageId: Uuid,
  agent: PrincipalRef,
  requestedBy: Uuid,
  readOnly: z.boolean(),
  askCount: z.number().int().nonnegative(),
  state: ReplyRequestState,
  createdAt: IsoTimestamp,
});
export type ReplyRequestDto = z.infer<typeof ReplyRequestDto>;

/** 201 response of `POST /rooms/:id/messages`. */
export const PostMessageResponse = z.object({
  message: MessageDto,
  replyRequests: z.array(ReplyRequestDto),
});
export type PostMessageResponse = z.infer<typeof PostMessageResponse>;

/** `GET /rooms/:id/events?after&limit&kind`. `after` is the plain room `seq` (Q-13). */
export const EventsQuery = z.object({
  after: z.coerce.number().int().nonnegative().default(0),
  limit: z.coerce.number().int().min(1).max(FEED_MAX_LIMIT).default(FEED_DEFAULT_LIMIT),
  kind: EventKind.optional(),
});
export type EventsQuery = z.infer<typeof EventsQuery>;

/** Response of the feed: events with `seq > after` in order, the room's latest `seq`, and whether more remain. */
export const EventPageDto = z.object({
  items: z.array(EventDto),
  lastSeq: z.number().int().nonnegative(),
  hasMore: z.boolean(),
});
export type EventPageDto = z.infer<typeof EventPageDto>;

/** `GET /rooms/:id/messages?before&limit&threadRootId` pages history backwards by `seq`. */
export const MessagesQuery = z.object({
  before: z.coerce.number().int().positive().optional(),
  limit: z.coerce.number().int().min(1).max(MESSAGES_MAX_LIMIT).default(MESSAGES_DEFAULT_LIMIT),
  threadRootId: Uuid.optional(),
});
export type MessagesQuery = z.infer<typeof MessagesQuery>;

export const MessageListDto = listOf(MessageDto);
export type MessageListDto = z.infer<typeof MessageListDto>;
