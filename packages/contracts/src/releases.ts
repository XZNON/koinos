import { z } from 'zod';
import { CommandKey, IsoTimestamp, PrincipalRef, Uuid } from './common.js';
import { PublicationState } from './states.js';

const RoomRef = z.object({ id: Uuid, name: z.string() });

/** One cited decision revision of a publication with the head it is compared to (Q-02). */
export const CitedRevisionDto = z.object({
  id: Uuid,
  key: z.string(),
  revNo: z.number().int().positive(),
  headRevNo: z.number().int().nonnegative(),
});
export type CitedRevisionDto = z.infer<typeof CitedRevisionDto>;

export const PublicationDto = z.object({
  id: Uuid,
  sourceRoom: RoomRef,
  audienceRoom: RoomRef,
  taskId: Uuid.nullable(),
  /** The exact text that crosses rooms (05 Publication). */
  body: z.string(),
  citedDecisionRevisions: z.array(CitedRevisionDto),
  allowExternal: z.boolean(),
  state: PublicationState,
  releasedBy: PrincipalRef.nullable(),
  releasedAt: IsoTimestamp.nullable(),
  supersededBy: Uuid.nullable(),
  createdAt: IsoTimestamp,
  /** A cited revision is no longer the head: release is refused with `source_updated` (ruling 5). */
  sourceChanged: z.boolean(),
  viewer: z.object({ canRelease: z.boolean(), canReject: z.boolean(), canWithdraw: z.boolean() }),
});
export type PublicationDto = z.infer<typeof PublicationDto>;

/** `POST /rooms/:id/publications`: a release request from the source room. */
export const RequestReleaseBody = z.object({
  commandKey: CommandKey,
  audienceRoomId: Uuid,
  body: z.string().trim().min(1).max(20_000),
  taskId: Uuid.optional(),
  citedDecisionRevisionIds: z.array(Uuid).max(50).default([]),
});
export type RequestReleaseBody = z.infer<typeof RequestReleaseBody>;

/** `POST /publications/:id/release`: must equal the pending body exactly (05). */
export const ReleaseBody = z.object({
  commandKey: CommandKey,
  body: z.string().min(1).max(20_000),
});
export type ReleaseBody = z.infer<typeof ReleaseBody>;

/** `POST /publications/:id/reject|withdraw`. Role-gated: no `controlGeneration`. */
export const PublicationCommandBody = z.object({ commandKey: CommandKey });
export type PublicationCommandBody = z.infer<typeof PublicationCommandBody>;

export const PublicationListQuery = z.object({ direction: z.enum(['incoming', 'outgoing']) });
export type PublicationListQuery = z.infer<typeof PublicationListQuery>;

/** `POST /holds/:id/grant-clearance`. Role-gated: no `controlGeneration`. */
export const GrantClearanceBody = z.object({ commandKey: CommandKey });
export type GrantClearanceBody = z.infer<typeof GrantClearanceBody>;
