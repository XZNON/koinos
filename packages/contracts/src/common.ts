import { z } from 'zod';
import { PrincipalKind } from './states.js';

export const Uuid = z.string().uuid();
export type Uuid = z.infer<typeof Uuid>;

/** Client-generated idempotency key: a uuid v7 (06 §Idempotency). */
export const CommandKey = z
  .string()
  .regex(
    /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
    'commandKey must be a uuid v7',
  );
export type CommandKey = z.infer<typeof CommandKey>;

/** ISO 8601 timestamp as serialised by `Date#toISOString()`. */
export const IsoTimestamp = z.string().datetime({ offset: true });
export type IsoTimestamp = z.infer<typeof IsoTimestamp>;

/** Person or agent as shown to a viewer. `actsFor` is set for external agents ("<agent> for <person>", DN-5). */
export const PrincipalRef = z.object({
  id: Uuid,
  kind: PrincipalKind,
  displayName: z.string(),
  simulated: z.boolean(),
  actsFor: z.object({ id: Uuid, displayName: z.string() }).nullable(),
  /** A helper (S16, D24): who created it and whether its task has ended; absent for every other principal. */
  helper: z
    .object({
      by: z.object({ id: Uuid, displayName: z.string() }).nullable(),
      retired: z.boolean(),
    })
    .optional(),
});
export type PrincipalRef = z.infer<typeof PrincipalRef>;

/** `{ items }` list wrapper (06 §Conventions). */
export function listOf<T extends z.ZodTypeAny>(item: T) {
  return z.object({ items: z.array(item) });
}
