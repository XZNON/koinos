import { GrantClearanceBody, Uuid } from '@koinos/contracts';
import { grantClearanceCommand } from '@koinos/core';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { requireAuth } from '../plugins/auth.js';
import type { RouteRegistrar } from './types.js';

const IdParams = z.object({ id: Uuid });

/** `POST /holds/:id/grant-clearance` (06 Artifacts): role-gated, never sends. */
export const clearanceRoutes: RouteRegistrar = (zodApp, { db }) => {
  const app = zodApp.withTypeProvider<ZodTypeProvider>();
  app.post(
    '/holds/:id/grant-clearance',
    { config: { auth: 'either' as const }, schema: { params: IdParams, body: GrantClearanceBody } },
    async (req, reply) => {
      const out = await grantClearanceCommand(db, requireAuth(req).actor, req.params.id, req.body);
      return reply.code(out.status).send(out.body);
    },
  );
};
