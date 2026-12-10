import { z } from 'zod';
import { CommandKey, IsoTimestamp, PrincipalRef, Uuid } from './common.js';
import { HoldClearMode, HoldKind, HoldState } from './states.js';

export const HoldViewer = z.object({
  canMarkReady: z.boolean(),
  canBackupClear: z.boolean(),
  canOverrideStale: z.boolean(),
  /** The actor is `disclosure_owner` of the publication's source room (05 Hold). */
  canGrantClearance: z.boolean(),
});
export type HoldViewer = z.infer<typeof HoldViewer>;

export const HoldDto = z.object({
  id: Uuid,
  actionId: Uuid,
  kind: HoldKind,
  reason: z.string(),
  state: HoldState,
  placedBy: PrincipalRef,
  publicationId: Uuid.nullable(),
  /** A clearance hold: the publication's source room (10 §4.4). */
  publication: z
    .object({ id: Uuid, sourceRoomId: Uuid, sourceRoomName: z.string() })
    .nullable()
    .default(null),
  decisionRevision: z
    .object({
      id: Uuid,
      decisionId: Uuid,
      key: z.string(),
      revNo: z.number().int().positive(),
      headRevNo: z.number().int().nonnegative(),
    })
    .nullable(),
  clearMode: HoldClearMode.nullable(),
  clearedBy: PrincipalRef.nullable(),
  clearReason: z.string().nullable(),
  createdAt: IsoTimestamp,
  clearedAt: IsoTimestamp.nullable(),
  viewer: HoldViewer,
});
export type HoldDto = z.infer<typeof HoldDto>;

const Reason = z.string().trim().min(1).max(2000);

/** Role-gated, so no `controlGeneration` (06 Conventions). */
export const PlaceHoldBody = z.object({ commandKey: CommandKey, reason: Reason });
export type PlaceHoldBody = z.infer<typeof PlaceHoldBody>;

export const ReasonBody = z.object({ commandKey: CommandKey, reason: Reason });
export type ReasonBody = z.infer<typeof ReasonBody>;

export const MarkReadyBody = z.object({ commandKey: CommandKey });
export type MarkReadyBody = z.infer<typeof MarkReadyBody>;
