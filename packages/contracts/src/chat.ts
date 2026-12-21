import { z } from 'zod';
import { CommandKey, IsoTimestamp, PrincipalRef, Uuid, listOf } from './common.js';
import { EventDto, EventKind } from './events.js';
import { PublicationState, ReplyRequestState } from './states.js';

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
  /** The message came from a read-only run (INV-10); the UI labels it Read-only. */
  readOnly: z.boolean().default(false),
  /** Home messages only: the room the message is about (the "about room" picker). */
  aboutRoomId: Uuid.nullable().default(null),
  publicationId: Uuid.nullable(),
  /** A message that carries a released answer (10 §3): the label comes from here. */
  release: z
    .object({
      publicationId: Uuid,
      sourceRoomName: z.string(),
      releasedBy: PrincipalRef.nullable(),
      state: PublicationState,
    })
    .nullable()
    .default(null),
  /** What the viewer may do with this message, computed by the server (never derived in the UI). `recordDecision`: the author or a `decision_authority` holder of a person's message; it gates the "Record?" chip (S12). */
  viewerCan: z.object({ recordDecision: z.boolean() }).default({ recordDecision: false }),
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
  /** Home only: a room the author may read, which the personal agent may read for this message. */
  aboutRoomId: Uuid.optional(),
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
  /** 1-based place among the agent's queued requests in the room; null unless `queued`. */
  queuePosition: z.number().int().positive().nullable(),
  /** Why the request was `declined`; null otherwise. */
  declineReason: z.string().nullable(),
  /** True while the request's run is `paused_provider` (provider outage, retrying). */
  pausedProvider: z.boolean(),
  /** A `failed` request whose run was refused by the kill switch (`Paused: model access off`). */
  modelAccessOff: z.boolean(),
  /** A `queued` request stopped by a daily ceiling starts again at this time (DN-12). */
  resumeAt: IsoTimestamp.nullable(),
  /** The live run of a `running` request, for `POST /runs/:id/stop`; null otherwise. */
  runId: Uuid.nullable(),
});
export type ReplyRequestDto = z.infer<typeof ReplyRequestDto>;

/** `POST /reply-requests/:id/cancel|retry`. */
export const ReplyRequestActionBody = z.object({ commandKey: CommandKey });
export type ReplyRequestActionBody = z.infer<typeof ReplyRequestActionBody>;

/** One manifest source a viewer may read (`GET /messages/:id/provenance`). `reason` is the compiler section. */
export const ProvenanceSourceDto = z.object({
  kind: z.enum([
    'agent_definition',
    'message',
    'decision_revision',
    'publication',
    'task',
    'artifact',
  ]),
  id: Uuid,
  revision: z.number().int().nonnegative(),
  reason: z.string(),
  /** A `publication` source: the room it was released from; null for every other kind. */
  sourceRoomName: z.string().nullable().default(null),
  /** A `task` or `artifact` source: its title; null for every other kind. */
  title: z.string().nullable().default(null),
});
export type ProvenanceSourceDto = z.infer<typeof ProvenanceSourceDto>;

export const ProvenanceDto = z.object({
  runId: Uuid,
  sources: z.array(ProvenanceSourceDto),
  /** Manifest sources the viewer may not read (INV-04): counted, never named. */
  hiddenCount: z.number().int().nonnegative(),
  /** Reads the run attempted that were `not_found` (10 §3): a count, never an ID or title (INV-04). */
  deniedReadCount: z.number().int().nonnegative().default(0),
});
export type ProvenanceDto = z.infer<typeof ProvenanceDto>;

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
