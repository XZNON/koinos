import { z } from 'zod';
import { CommandKey, IsoTimestamp, Uuid } from './common.js';
import { SubjectKind } from './events.js';
import { NotificationPriority, NotificationState } from './states.js';

/** Subject reference only, never the subject's content (INV-26). */
export const NotificationDto = z
  .object({
    id: Uuid,
    priority: NotificationPriority,
    kind: z.string(),
    state: NotificationState,
    roomId: Uuid.nullable(),
    subjectKind: SubjectKind,
    subjectId: Uuid,
    /** Present only while the recipient can still read the room (ruling 11). */
    roomName: z.string().nullable(),
    createdAt: IsoTimestamp,
    seenAt: IsoTimestamp.nullable(),
  })
  .strict();
export type NotificationDto = z.infer<typeof NotificationDto>;

/** `GET /notifications?state&priority&after`. `after` is a uuid v7 cursor: items with a greater id. */
export const NotificationsQuery = z.object({
  state: NotificationState.optional(),
  priority: z.coerce.number().int().min(0).max(3).optional(),
  after: Uuid.optional(),
});
export type NotificationsQuery = z.infer<typeof NotificationsQuery>;

export const NotificationListDto = z.object({
  items: z.array(NotificationDto),
  unreadCount: z.number().int().nonnegative(),
  p0Count: z.number().int().nonnegative(),
});
export type NotificationListDto = z.infer<typeof NotificationListDto>;

/** `POST /notifications/:id/open`. */
export const OpenNotificationBody = z.object({ commandKey: CommandKey });
export type OpenNotificationBody = z.infer<typeof OpenNotificationBody>;

export const OpenNotificationResult = z.object({
  subject: z.object({ kind: SubjectKind, id: Uuid, roomId: Uuid.nullable() }),
});
export type OpenNotificationResult = z.infer<typeof OpenNotificationResult>;
