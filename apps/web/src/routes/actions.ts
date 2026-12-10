import { ApproveBody, CancelActionBody, ConfirmBody, Uuid } from '@koinos/contracts';
import { approveCommand, cancelActionCommand, confirmClaimCommand, getAction } from '@koinos/core';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { requireAuth } from '../plugins/auth.js';
import type { RouteRegistrar } from './types.js';

const IdParams = z.object({ id: Uuid });
const either = { auth: 'either' as const };

export const actionRoutes: RouteRegistrar = (zodApp, { db }) => {
  const app = zodApp.withTypeProvider<ZodTypeProvider>();

  app.get('/actions/:id', { config: either, schema: { params: IdParams } }, async (req) =>
    getAction(db, requireAuth(req).actor, req.params.id),
  );

  app.post(
    '/actions/:id/approve',
    { config: either, schema: { params: IdParams, body: ApproveBody } },
    async (req, reply) => {
      const out = await approveCommand(db, requireAuth(req).actor, req.params.id, req.body);
      return reply.code(out.status).send(out.body);
    },
  );

  // Claim half only (S6a); S6b adds the connector call after the claim commits.
  app.post(
    '/actions/:id/confirm',
    { config: either, schema: { params: IdParams, body: ConfirmBody } },
    async (req, reply) => {
      const auth = requireAuth(req);
      const out = await confirmClaimCommand(db, auth.actor, req.params.id, req.body, {
        hasForgeUserToken: auth.forge?.user !== undefined,
      });
      return reply.code(out.status).send(out.body);
    },
  );

  app.post(
    '/actions/:id/cancel',
    { config: either, schema: { params: IdParams, body: CancelActionBody } },
    async (req, reply) => {
      const out = await cancelActionCommand(db, requireAuth(req).actor, req.params.id, req.body);
      return reply.code(out.status).send(out.body);
    },
  );
};
