import { z } from 'zod';
import { IsoTimestamp } from './common.js';
import { InvitationKind } from './states.js';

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
