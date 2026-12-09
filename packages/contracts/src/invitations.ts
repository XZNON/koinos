import { z } from 'zod';
import { CommandKey, IsoTimestamp, Uuid } from './common.js';
import { HouseLevel, InvitationKind, InvitationState } from './states.js';

/** Link tokens travel in bodies only, never in paths or query strings (06). */
const LinkToken = z.string().min(1).max(256);

/** `POST /invitations/preview` (public). */
export const PreviewInvitationBody = z.object({ token: LinkToken });
export type PreviewInvitationBody = z.infer<typeof PreviewInvitationBody>;

export const InvitationPreviewDto = z.object({
  kind: InvitationKind,
  workspaceName: z.string(),
  houseName: z.string().optional(),
  email: z.string().optional(),
  expiresAt: IsoTimestamp,
});
export type InvitationPreviewDto = z.infer<typeof InvitationPreviewDto>;

/**
 * `POST /invitations/accept` (public or cookie). Member kind: a new account needs `password`
 * (8 to 1024 characters) and may set `displayName`; an existing account signs in with its password.
 * When the invitation carries an email, `email` must match it (case-insensitive).
 */
export const AcceptInvitationBody = z.object({
  token: LinkToken,
  email: z.string().trim().min(1).max(320).optional(),
  password: z.string().min(8).max(1024).optional(),
  displayName: z.string().trim().min(1).max(100).optional(),
});
export type AcceptInvitationBody = z.infer<typeof AcceptInvitationBody>;

/** `POST /invitations`. S2b implements the route; the contract is frozen here. */
export const CreateInvitationBody = z.object({
  commandKey: CommandKey,
  kind: z.enum(['member', 'password_reset']),
  email: z.string().trim().min(1).max(320).optional(),
  houseId: Uuid.optional(),
  houseLevel: HouseLevel.optional(),
  roomIds: z.array(Uuid).max(100).default([]),
  targetPrincipalId: Uuid.optional(),
});
export type CreateInvitationBody = z.infer<typeof CreateInvitationBody>;

/** A pending invitation as listed. The token and link are never part of it (DN-1). */
export const InvitationDto = z.object({
  id: Uuid,
  kind: InvitationKind,
  state: InvitationState,
  email: z.string().nullable(),
  houseId: Uuid.nullable(),
  houseLevel: HouseLevel.nullable(),
  roomIds: z.array(Uuid),
  targetPrincipalId: Uuid.nullable(),
  expiresAt: IsoTimestamp,
  createdAt: IsoTimestamp,
});
export type InvitationDto = z.infer<typeof InvitationDto>;

/**
 * `POST /invitations` response (201). `link` is the one-time secret: present only in the response
 * that created the invitation. A replay returns the same metadata without it (DN-1, 06 §Idempotency).
 */
export const CreateInvitationResponse = z.object({
  invitation: InvitationDto,
  link: z.string().optional(),
});
export type CreateInvitationResponse = z.infer<typeof CreateInvitationResponse>;

export const InvitationListDto = z.object({ items: z.array(InvitationDto) });
export type InvitationListDto = z.infer<typeof InvitationListDto>;
