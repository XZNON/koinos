import { z } from 'zod';
import { PrincipalRef, Uuid } from './common.js';
import { RoomAccess, RoomKind, RoomRole } from './states.js';

export const RoomMemberDto = z.object({
  principal: PrincipalRef,
  access: RoomAccess,
  roles: z.array(RoomRole),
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
});
export type RoomDto = z.infer<typeof RoomDto>;
