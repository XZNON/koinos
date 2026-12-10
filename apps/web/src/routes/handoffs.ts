import {
  AcceptHandoffBody,
  HandoffCommandBody,
  ListHandoffsQuery,
  OfferHandoffBody,
  Uuid,
} from '@koinos/contracts';
import {
  acceptHandoffCommand,
  cancelHandoffCommand,
  declineHandoffCommand,
  getHandoff,
  listHandoffs,
  offerHandoffCommand,
  returnHandoffCommand,
  revokeHandoffCommand,
} from '@koinos/core';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { requireAuth } from '../plugins/auth.js';
import type { RouteRegistrar } from './types.js';

const IdParams = z.object({ id: Uuid });
const either = { auth: 'either' as const };

export const handoffRoutes: RouteRegistrar = (zodApp, { db }) => {
  const app = zodApp.withTypeProvider<ZodTypeProvider>();

  app.post(
    '/handoffs',
    { config: either, schema: { body: OfferHandoffBody } },
    async (req, reply) => {
      const out = await offerHandoffCommand(db, requireAuth(req).actor, req.body);
      return reply.code(out.status).send(out.body);
    },
  );

  app.get(
    '/handoffs',
    { config: either, schema: { querystring: ListHandoffsQuery } },
    async (req) => ({ items: await listHandoffs(db, requireAuth(req).actor) }),
  );

  app.get('/handoffs/:id', { config: either, schema: { params: IdParams } }, async (req) =>
    getHandoff(db, requireAuth(req).actor, req.params.id),
  );

  app.post(
    '/handoffs/:id/accept',
    { config: either, schema: { params: IdParams, body: AcceptHandoffBody } },
    async (req, reply) => {
      const out = await acceptHandoffCommand(db, requireAuth(req).actor, req.params.id, req.body);
      return reply.code(out.status).send(out.body);
    },
  );

  const decisions = {
    decline: declineHandoffCommand,
    cancel: cancelHandoffCommand,
    return: returnHandoffCommand,
    revoke: revokeHandoffCommand,
  };
  for (const [name, command] of Object.entries(decisions)) {
    app.post(
      `/handoffs/:id/${name}`,
      { config: either, schema: { params: IdParams, body: HandoffCommandBody } },
      async (req, reply) => {
        const out = await command(db, requireAuth(req).actor, req.params.id, req.body);
        return reply.code(out.status).send(out.body);
      },
    );
  }
};
