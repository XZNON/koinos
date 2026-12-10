import { z } from 'zod';
import { CommandKey, IsoTimestamp, PrincipalRef, Uuid } from './common.js';
import { HandoffKind, HandoffState } from './states.js';

/** DN-7: a control lease lasts 30 minutes by default and at most 4 hours; an offer waits 24 hours. */
export const LEASE_DEFAULT_MINUTES = 30;
export const LEASE_MAX_MINUTES = 240;
export const HANDOFF_OFFER_HOURS = 24;

/** The room or task a handoff is about. `name` is the room name or the task title. */
export const HandoffTarget = z.object({
  kind: z.enum(['room', 'task']),
  id: Uuid,
  name: z.string(),
});
export type HandoffTarget = z.infer<typeof HandoffTarget>;

/** What a `pending_checkpoint` transfer waits for (#36 Q12): live attempts and dispatching sends. */
export const HandoffWaitingFor = z.object({
  attempts: z.array(z.object({ taskId: Uuid, attemptNo: z.number().int(), title: z.string() })),
  dispatchingActionIds: z.array(Uuid),
});
export type HandoffWaitingFor = z.infer<typeof HandoffWaitingFor>;

/**
 * What the viewer may do to this handoff now (the same rule the commands use, 05). Command responses
 * carry all false: they have no viewer context, so clients reload.
 */
export const HandoffViewerCan = z.object({
  accept: z.boolean(),
  decline: z.boolean(),
  cancel: z.boolean(),
  return: z.boolean(),
  revoke: z.boolean(),
});
export type HandoffViewerCan = z.infer<typeof HandoffViewerCan>;

export const NO_HANDOFF_VIEWER_CAN: HandoffViewerCan = {
  accept: false,
  decline: false,
  cancel: false,
  return: false,
  revoke: false,
};

export const HandoffDto = z.object({
  id: Uuid,
  kind: HandoffKind,
  target: HandoffTarget,
  /** The room the target lives in (the room itself for a room target). */
  roomId: Uuid,
  from: PrincipalRef,
  to: PrincipalRef,
  state: HandoffState,
  /** The generation the offer saw (`control_generation` for a lease, `ownership_generation` for a transfer); accept sends it back. */
  expectedGeneration: z.number().int().nonnegative(),
  offerExpiresAt: IsoTimestamp,
  leaseExpiresAt: IsoTimestamp.optional(),
  decidedAt: IsoTimestamp.optional(),
  /** Only while the state is `pending_checkpoint`. */
  waitingFor: HandoffWaitingFor.optional(),
  viewerCan: HandoffViewerCan.default(NO_HANDOFF_VIEWER_CAN),
});
export type HandoffDto = z.infer<typeof HandoffDto>;

/** `POST /handoffs`: exactly one of `roomId` and `taskId`; `leaseMinutes` only for a lease. */
export const OfferHandoffBody = z
  .object({
    commandKey: CommandKey,
    kind: HandoffKind,
    roomId: Uuid.optional(),
    taskId: Uuid.optional(),
    toPrincipalId: Uuid,
    /** `control_generation` for a lease, `ownership_generation` for a transfer. */
    expectedGeneration: z.number().int().nonnegative(),
    leaseMinutes: z.number().int().min(1).max(LEASE_MAX_MINUTES).optional(),
  })
  .refine((b) => (b.roomId === undefined) !== (b.taskId === undefined), {
    message: 'Give exactly one of roomId and taskId',
  })
  .refine((b) => b.kind === 'lease' || b.leaseMinutes === undefined, {
    message: 'leaseMinutes applies to a lease only',
  });
export type OfferHandoffBody = z.infer<typeof OfferHandoffBody>;

export const AcceptHandoffBody = z.object({
  commandKey: CommandKey,
  expectedGeneration: z.number().int().nonnegative(),
});
export type AcceptHandoffBody = z.infer<typeof AcceptHandoffBody>;

/** decline, cancel, return, revoke. */
export const HandoffCommandBody = z.object({ commandKey: CommandKey });
export type HandoffCommandBody = z.infer<typeof HandoffCommandBody>;

/** `GET /handoffs`: every result is already limited to the actor's own open handoffs, so `mine` is accepted and ignored. */
export const ListHandoffsQuery = z.object({ mine: z.string().optional() });
export type ListHandoffsQuery = z.infer<typeof ListHandoffsQuery>;
