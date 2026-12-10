import { z } from 'zod';
import { Uuid } from './common.js';
import { HouseSummaryDto } from './houses.js';
import { NotificationDto } from './notifications.js';
import { RoomSummaryDto } from './rooms.js';
import { HandoffDto } from './handoffs.js';
import { TaskSummaryDto } from './tasks.js';

/** `GET /home`. `openHandoffs` are the open handoffs to or from the actor. */
export const HomeDto = z.object({
  homeRoomId: Uuid,
  inbox: z.array(NotificationDto).max(5),
  myTasks: z.array(TaskSummaryDto),
  openHandoffs: z.array(HandoffDto),
  houses: z.array(z.object({ house: HouseSummaryDto, rooms: z.array(RoomSummaryDto) })),
});
export type HomeDto = z.infer<typeof HomeDto>;
