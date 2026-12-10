import { StopRunBody, Uuid } from '@koinos/contracts';
import { stopRunCommand } from '@koinos/core';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { requireAuth } from '../plugins/auth.js';
import type { RouteRegistrar } from './types.js';

const IdParams = z.object({ id: Uuid });

export const runRoutes: RouteRegistrar = (zodApp, { db }) => {
  const app = zodApp.withTypeProvider<ZodTypeProvider>();

  app.post(
    '/runs/:id/stop',
    { config: { auth: 'either' as const }, schema: { params: IdParams, body: StopRunBody } },
    async (req, reply) => {
      const out = await stopRunCommand(db, requireAuth(req).actor, req.params.id, req.body);
      return reply.code(out.status).send(out.body);
    },
  );
};
