import { CommandBody, SetMemberBody, Uuid } from '@koinos/contracts';
import { removeMemberCommand, setMemberCommand } from '@koinos/core';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { requireAuth } from '../plugins/auth.js';
import type { RouteRegistrar } from './types.js';

const MemberParams = z.object({ id: Uuid, principalId: Uuid });

export const memberRoutes: RouteRegistrar = (zodApp, { db }) => {
  const app = zodApp.withTypeProvider<ZodTypeProvider>();

  app.put(
    '/rooms/:id/members/:principalId',
    { config: { auth: 'either' }, schema: { params: MemberParams, body: SetMemberBody } },
    async (req, reply) => {
      const { id, principalId } = req.params;
      const out = await setMemberCommand(db, requireAuth(req).actor, id, principalId, req.body);
      return reply.code(out.status).send(out.body);
    },
  );

  app.delete(
    '/rooms/:id/members/:principalId',
    { config: { auth: 'either' }, schema: { params: MemberParams, body: CommandBody } },
    async (req, reply) => {
      const { id, principalId } = req.params;
      const out = await removeMemberCommand(
        db,
        requireAuth(req).actor,
        id,
        principalId,
        req.body.commandKey,
      );
      return reply.code(out.status).send();
    },
  );
};
