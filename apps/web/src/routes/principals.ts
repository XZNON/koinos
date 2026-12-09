import { PrincipalsQuery } from '@koinos/contracts';
import { listPrincipals } from '@koinos/core';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { requireAuth } from '../plugins/auth.js';
import type { RouteRegistrar } from './types.js';

export const principalRoutes: RouteRegistrar = (zodApp, { db }) => {
  const app = zodApp.withTypeProvider<ZodTypeProvider>();

  app.get(
    '/principals',
    { config: { auth: 'either' }, schema: { querystring: PrincipalsQuery } },
    async (req) => ({ items: await listPrincipals(db, requireAuth(req).actor, req.query) }),
  );
};
