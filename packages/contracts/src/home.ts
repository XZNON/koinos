import { z } from 'zod';
import { Uuid } from './common.js';
import { HouseSummaryDto } from './houses.js';
import { NotificationDto } from './notifications.js';
import { RoomSummaryDto } from './rooms.js';
import { HandoffKind, HandoffState } from './states.js';
import { TaskSummaryDto } from './tasks.js';

/** Minimal shape until S8 replaces it with the full `HandoffDto`. */
export const HandoffDto = z.object({
  id: Uuid,
  roomId: Uuid,
  kind: HandoffKind,
  state: HandoffState,
});
export type HandoffDto = z.infer<typeof HandoffDto>;

/** `GET /home`. `myTasks` and `openHandoffs` are `[]` until S5 and S8. */
export const HomeDto = z.object({
  homeRoomId: Uuid,
  inbox: z.array(NotificationDto).max(5),
  myTasks: z.array(TaskSummaryDto),
  openHandoffs: z.array(HandoffDto),
  houses: z.array(z.object({ house: HouseSummaryDto, rooms: z.array(RoomSummaryDto) })),
});
export type HomeDto = z.infer<typeof HomeDto>;
