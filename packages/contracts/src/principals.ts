import { z } from 'zod';
import { PrincipalRef, Uuid, listOf } from './common.js';

/** A person or agent as shown in pickers; the same shape as `PrincipalRef`. */
export const PrincipalDto = PrincipalRef;
export type PrincipalDto = z.infer<typeof PrincipalDto>;

/** `GET /principals?q&roomId`. */
export const PrincipalsQuery = z.object({
  q: z.string().trim().max(100).optional(),
  roomId: Uuid.optional(),
});
export type PrincipalsQuery = z.infer<typeof PrincipalsQuery>;

export const PrincipalListDto = listOf(PrincipalDto);
export type PrincipalListDto = z.infer<typeof PrincipalListDto>;
