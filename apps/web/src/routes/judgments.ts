import { DismissJudgmentBody, Uuid } from '@koinos/contracts';
import { dismissJudgmentCommand } from '@koinos/core';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { requireAuth } from '../plugins/auth.js';
import type { RouteRegistrar } from './types.js';

const IdParams = z.object({ id: Uuid });

/** Judgment routes (06 Decisions, judgments and releases). Advisory only (INV-11). */
export const judgmentRoutes: RouteRegistrar = (zodApp, { db }) => {
  const app = zodApp.withTypeProvider<ZodTypeProvider>();

  app.post(
    '/judgments/:id/dismiss',
    {
      config: { auth: 'either' as const },
      schema: { params: IdParams, body: DismissJudgmentBody },
    },
    async (req, reply) => {
      const out = await dismissJudgmentCommand(db, requireAuth(req).actor, req.params.id, req.body);
      return reply.code(out.status).send();
    },
  );
};
