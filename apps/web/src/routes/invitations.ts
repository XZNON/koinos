import { AcceptInvitationBody, PreviewInvitationBody } from '@koinos/contracts';
import { acceptMemberInvitation, previewInvitation } from '@koinos/core';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { buildSessionDto } from '../auth/session-dto.js';
import { createSession } from '../auth/sessions.js';
import { setSessionCookie, type RouteRegistrar } from './types.js';

// Link tokens travel in bodies only (06) and are never logged or stored by this layer.
export const invitationRoutes: RouteRegistrar = (zodApp, deps) => {
  const { db } = deps;
  const app = zodApp.withTypeProvider<ZodTypeProvider>();

  app.post(
    '/invitations/preview',
    { config: { auth: 'public', limit: 'auth' }, schema: { body: PreviewInvitationBody } },
    async (req) => previewInvitation(db, req.body.token),
  );

  app.post(
    '/invitations/accept',
    { config: { auth: 'public', limit: 'auth' }, schema: { body: AcceptInvitationBody } },
    async (req, reply) => {
      const accepted = await acceptMemberInvitation(db, req.body);
      const token = await createSession(db, {
        userAccountId: accepted.userAccountId,
        workspaceId: accepted.actor.workspaceId,
        principalId: accepted.actor.principalId,
      });
      setSessionCookie(reply, deps, token);
      return buildSessionDto(db, accepted.userAccountId, accepted.actor);
    },
  );
};
