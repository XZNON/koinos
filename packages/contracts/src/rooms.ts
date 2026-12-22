import { z } from 'zod';
import { CommandKey, PrincipalRef, Uuid, listOf } from './common.js';
import { HandoffDto } from './handoffs.js';
import { RoomAccess, RoomKind, RoomRole, RoomStatus } from './states.js';

/** `via` says why a member can read: an explicit row, or a House `full` grant (INV-03). */
export const RoomMemberVia = z.enum(['member', 'house']);
export type RoomMemberVia = z.infer<typeof RoomMemberVia>;

export const RoomMemberDto = z.object({
  principal: PrincipalRef,
  access: RoomAccess,
  roles: z.array(RoomRole),
  via: RoomMemberVia,
});
export type RoomMemberDto = z.infer<typeof RoomMemberDto>;

/**
 * `GET /rooms/:id`. `openHandoff` (S8) is appended later as an optional field.
 * `lastSeq` is the room's latest event sequence, the starting point for polling.
 */
export const RoomDto = z.object({
  id: Uuid,
  houseId: Uuid.nullable(),
  kind: RoomKind,
  name: z.string(),
  status: RoomStatus,
  lead: PrincipalRef.nullable(),
  controller: PrincipalRef.nullable(),
  controlGeneration: z.number().int().nonnegative(),
  ownershipGeneration: z.number().int().nonnegative(),
  master: PrincipalRef.nullable(),
  myAccess: RoomAccess,
  myRoles: z.array(RoomRole),
  members: z.array(RoomMemberDto),
  judgmentsEnabled: z.boolean(),
  lastSeq: z.number().int().nonnegative(),
  openHandoff: HandoffDto.optional(),
  /** One line on what the room is for, from an agent's space proposal (D25). */
  purpose: z.string().nullable().optional(),
  /** The agent whose approved space proposal created this room (D25). */
  proposedBy: PrincipalRef.nullable().optional(),
  /**
   * The server's answer for this viewer: `offerControl` is the lead of a non-Home room with no open
   * handoff; `control` is the effective controller (others' agent turns are read-only, INV-10).
   */
  viewerCan: z
    .object({ offerControl: z.boolean(), control: z.boolean() })
    .default({ offerControl: false, control: false }),
});
export type RoomDto = z.infer<typeof RoomDto>;

/** An `ask_only` entry shows name and master only (INV-04); the exact key set is tested. */
export const AskOnlyRoomSummaryDto = z
  .object({
    id: Uuid,
    name: z.string(),
    master: PrincipalRef.nullable(),
    access: z.literal('ask_only'),
  })
  .strict();
export type AskOnlyRoomSummaryDto = z.infer<typeof AskOnlyRoomSummaryDto>;

export const DirectRoomSummaryDto = z
  .object({
    id: Uuid,
    name: z.string(),
    master: PrincipalRef.nullable(),
    access: z.literal('direct'),
    houseId: Uuid.nullable(),
    kind: RoomKind,
    lead: PrincipalRef.nullable(),
    lastSeq: z.number().int().nonnegative(),
  })
  .strict();
export type DirectRoomSummaryDto = z.infer<typeof DirectRoomSummaryDto>;

/** `GET /rooms` item. */
export const RoomSummaryDto = z.union([DirectRoomSummaryDto, AskOnlyRoomSummaryDto]);
export type RoomSummaryDto = z.infer<typeof RoomSummaryDto>;

export const RoomListDto = listOf(RoomSummaryDto);
export type RoomListDto = z.infer<typeof RoomListDto>;

/** `GET /rooms?houseId&kind`. */
export const RoomsQuery = z.object({ houseId: Uuid.optional(), kind: RoomKind.optional() });
export type RoomsQuery = z.infer<typeof RoomsQuery>;

/** `POST /rooms`. Homes are never created here. A workroom needs `originTaskId` (04 CHECK). */
export const CreateRoomBody = z
  .object({
    commandKey: CommandKey,
    houseId: Uuid,
    kind: z.enum(['room', 'private', 'workroom']),
    name: z.string().trim().min(1).max(100),
    memberIds: z.array(Uuid).max(200).default([]),
    agentIds: z.array(Uuid).max(50).default([]),
    originTaskId: Uuid.optional(),
  })
  .refine((b) => (b.kind === 'workroom') === (b.originTaskId !== undefined), {
    message: 'A workroom needs originTaskId, other kinds must not carry it',
    path: ['originTaskId'],
  });
export type CreateRoomBody = z.infer<typeof CreateRoomBody>;

/** `PATCH /rooms/:id`. */
export const UpdateRoomBody = z
  .object({
    commandKey: CommandKey,
    name: z.string().trim().min(1).max(100).optional(),
    judgmentsEnabled: z.boolean().optional(),
    status: RoomStatus.optional(),
  })
  .refine(
    (b) => b.name !== undefined || b.judgmentsEnabled !== undefined || b.status !== undefined,
    { message: 'Nothing to update' },
  );
export type UpdateRoomBody = z.infer<typeof UpdateRoomBody>;

/** `PUT /rooms/:id/members/:principalId`. */
export const SetMemberBody = z.object({
  commandKey: CommandKey,
  access: RoomAccess,
  roles: z.array(RoomRole).max(20).default([]),
});
export type SetMemberBody = z.infer<typeof SetMemberBody>;

/** `GET /rooms/:id/presence`: principals with a heartbeat in the last 30 seconds. */
export const PresenceDto = z.object({ present: z.array(PrincipalRef) });
export type PresenceDto = z.infer<typeof PresenceDto>;

/** Presence window (06). */
export const PRESENCE_WINDOW_MS = 30_000;
