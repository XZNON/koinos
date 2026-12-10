import { z } from 'zod';
import { CommandKey, PrincipalRef, Uuid } from './common.js';

/** `POST /demo/act-as`. No `commandKey`: a session re-point, idempotent like `/auth/workspace` (S13 ruling 1). */
export const ActAsBody = z.object({ principalId: Uuid.nullable() });
export type ActAsBody = z.infer<typeof ActAsBody>;

/** `POST /demo/setup` (S13b). */
export const DemoSetupBody = z.object({
  commandKey: CommandKey,
  issueKey: z.string().regex(/^[A-Z][A-Z0-9]+-\d+$/),
});
export type DemoSetupBody = z.infer<typeof DemoSetupBody>;

/** `POST /demo/faults`. */
export const DemoFaultBody = z.object({
  commandKey: CommandKey,
  kind: z.literal('drop_next_jira_reply'),
});
export type DemoFaultBody = z.infer<typeof DemoFaultBody>;

/** `GET /demo/personas`. */
export const PersonaListDto = z.array(PrincipalRef);
export type PersonaListDto = z.infer<typeof PersonaListDto>;

/** `201` of `POST /demo/setup`. */
export const DemoSetupDto = z.object({ houseId: Uuid });
export type DemoSetupDto = z.infer<typeof DemoSetupDto>;
