import {
  AcceptInvitationBody,
  CommandBody,
  CreateInvitationBody,
  PreviewInvitationBody,
  Uuid,
} from '@koinos/contracts';
import {
  acceptInvitation,
  createInvitationCommand,
  listInvitations,
  previewInvitation,
  revokeInvitationCommand,
} from '@koinos/core';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { buildSessionDto } from '../auth/session-dto.js';
import { createSession } from '../auth/sessions.js';
import { requireAuth } from '../plugins/auth.js';
import { setSessionCookie, type RouteRegistrar } from './types.js';

const InvitationParams = z.object({ id: Uuid });

// Link tokens travel in bodies only (06) and are never logged or stored by this layer.
export const invitationRoutes: RouteRegistrar = (zodApp, deps) => {
  const { db } = deps;
  const app = zodApp.withTypeProvider<ZodTypeProvider>();

  app.post(
    '/invitations',
    { config: { auth: 'either' }, schema: { body: CreateInvitationBody } },
    async (req, reply) => {
      const out = await createInvitationCommand(
        db,
        requireAuth(req).actor,
        req.body,
        deps.publicOrigin,
      );
      return reply.code(out.status).send(out.body);
    },
  );

  app.get('/invitations', { config: { auth: 'either' } }, async (req) => ({
    items: await listInvitations(db, requireAuth(req).actor),
  }));

  app.delete(
    '/invitations/:id',
    { config: { auth: 'either' }, schema: { params: InvitationParams, body: CommandBody } },
    async (req, reply) => {
      const out = await revokeInvitationCommand(
        db,
        requireAuth(req).actor,
        req.params.id,
        req.body.commandKey,
      );
      return reply.code(out.status).send();
    },
  );

  app.post(
    '/invitations/preview',
    { config: { auth: 'public', limit: 'auth' }, schema: { body: PreviewInvitationBody } },
    async (req) => previewInvitation(db, req.body.token),
  );

  app.post(
    '/invitations/accept',
    { config: { auth: 'public', limit: 'auth' }, schema: { body: AcceptInvitationBody } },
    async (req, reply) => {
      const accepted = await acceptInvitation(db, req.body);
      const token = await createSession(db, {
        userAccountId: accepted.userAccountId,
        workspaceId: accepted.actor.workspaceId,
        principalId: accepted.actor.principalId,
      });
      setSessionCookie(reply, deps, token);
      return buildSessionDto(db, accepted.userAccountId, accepted.actor, deps.demoAllowed);
    },
  );
};
