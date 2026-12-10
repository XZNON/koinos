import { z } from 'zod';
import { Uuid } from './common.js';

/** One atomic multiple-choice question. The caller writes the guard sentence and the `<untrusted>` wrapping (08 §6). */
export const SystemOneQuestion = z.object({
  id: z.string().min(1).max(64),
  prompt: z.string().min(1).max(12_000),
  options: z
    .array(z.string().min(1).max(200))
    .min(2)
    .max(5)
    .refine((o) => new Set(o).size === o.length, { message: 'options must be unique' }),
});
export type SystemOneQuestion = z.infer<typeof SystemOneQuestion>;

/** `POST /gateway/v1/systemone` body (08 §5). Snake_case like the rest of `/gateway`. */
export const SystemOneRequest = z.object({
  workspace_id: Uuid,
  route: z.string().min(1).max(100),
  questions: z
    .array(SystemOneQuestion)
    .min(1)
    .max(5)
    .refine((q) => new Set(q.map((x) => x.id)).size === q.length, {
      message: 'question ids must be unique',
    }),
});
export type SystemOneRequest = z.infer<typeof SystemOneRequest>;

/** `p` is the probability of `label`; `null` means no usable answer (S12 records `abstained`). */
export const SystemOneAnswer = z.object({
  id: z.string(),
  label: z.string().nullable(),
  p: z.number().min(0).max(1).nullable(),
});
export type SystemOneAnswer = z.infer<typeof SystemOneAnswer>;

export const SystemOneResponse = z.object({
  route: z.string(),
  model: z.string(),
  fallback_used: z.boolean(),
  answers: z.array(SystemOneAnswer),
  cost_microusd: z.number().int().nonnegative(),
  latency_ms: z.number().int().nonnegative(),
});
export type SystemOneResponse = z.infer<typeof SystemOneResponse>;
