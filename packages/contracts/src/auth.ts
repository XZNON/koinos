import { z } from 'zod';
import { PrincipalRef, Uuid } from './common.js';
import { WorkspaceOrigin } from './states.js';

/** `POST /auth/sign-in`. No `commandKey` (06 §Idempotency). Default workspace: most recently used. */
export const SignInBody = z.object({
  email: z.string().trim().min(1).max(320),
  password: z.string().min(1).max(1024),
  workspaceId: Uuid.optional(),
});
export type SignInBody = z.infer<typeof SignInBody>;

export const WorkspaceDto = z.object({
  id: Uuid,
  name: z.string(),
  origin: WorkspaceOrigin,
  demoMode: z.boolean(),
});
export type WorkspaceDto = z.infer<typeof WorkspaceDto>;

/** `GET /auth/session` and the response of sign-in, accept and workspace switch. */
export const SessionDto = z.object({
  actor: PrincipalRef,
  realPrincipal: PrincipalRef,
  workspace: WorkspaceDto,
  isAdmin: z.boolean(),
  /** The actor's Home room. */
  homeRoomId: Uuid,
  /** Workspaces the signed-in account belongs to. */
  workspaces: z.array(WorkspaceDto),
  personaSwitchAvailable: z.boolean(),
  /** Env on, real admin, workspace not a demo and without Houses: the Admin demo tab offers setup (S13 ruling 2). */
  demoSetupAvailable: z.boolean(),
});
export type SessionDto = z.infer<typeof SessionDto>;

/** `POST /auth/workspace`. */
export const SwitchWorkspaceBody = z.object({ workspaceId: Uuid });
export type SwitchWorkspaceBody = z.infer<typeof SwitchWorkspaceBody>;
