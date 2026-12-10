import { z } from 'zod';
import { CommandKey, IsoTimestamp, Uuid } from './common.js';
import { RunError, RunState } from './states.js';

/** A run as shown to the room (`run.*` events carry it; tokens and hashes never leave the server). */
export const RunDto = z.object({
  id: Uuid,
  roomId: Uuid,
  agentPrincipalId: Uuid,
  replyRequestId: Uuid.nullable(),
  state: RunState,
  error: RunError.nullable(),
  readOnly: z.boolean(),
  createdAt: IsoTimestamp,
  endedAt: IsoTimestamp.nullable(),
});
export type RunDto = z.infer<typeof RunDto>;

/** `POST /runs/:id/stop` (06). */
export const StopRunBody = z.object({ commandKey: CommandKey });
export type StopRunBody = z.infer<typeof StopRunBody>;

/** `GET /runs/:id/viewer`: what the viewer may do to this run, decided by the server (the chip's Stop). */
export const RunViewerDto = z.object({ stop: z.boolean() });
export type RunViewerDto = z.infer<typeof RunViewerDto>;
