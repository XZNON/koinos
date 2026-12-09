import { Uuid } from '@koinos/contracts';
import { getProvenance } from '@koinos/core';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { requireAuth } from '../plugins/auth.js';
import type { RouteRegistrar } from './types.js';

export const provenanceRoutes: RouteRegistrar = (zodApp, { db }) => {
  const app = zodApp.withTypeProvider<ZodTypeProvider>();
  app.get(
    '/messages/:id/provenance',
    { config: { auth: 'either' }, schema: { params: z.object({ id: Uuid }) } },
    async (req) => getProvenance(db, requireAuth(req).actor, req.params.id),
  );
};
