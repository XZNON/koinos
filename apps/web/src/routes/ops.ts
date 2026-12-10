import { OpsSummaryQuery } from '@koinos/contracts';
import { opsSummary } from '@koinos/core';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { requireAuth } from '../plugins/auth.js';
import type { RouteRegistrar } from './types.js';

/** `GET /ops/summary` (06, DN-18): the workspace admin's own spend, queue and run numbers. */
export const opsRoutes: RouteRegistrar = (zodApp, { db, killSwitch }) => {
  const app = zodApp.withTypeProvider<ZodTypeProvider>();
  app.get(
    '/ops/summary',
    { config: { auth: 'either' }, schema: { querystring: OpsSummaryQuery } },
    async (req) =>
      opsSummary(db, requireAuth(req).actor, {
        days: req.query.days,
        killSwitch: killSwitch ?? false,
      }),
  );
};
