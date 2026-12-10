import { DecideBody, ProposeDecisionBody, RevisionCommandBody, Uuid } from '@koinos/contracts';
import {
  approveRevisionCommand,
  getDecision,
  listRoomDecisions,
  proposeDecisionCommand,
  rejectRevisionCommand,
  withdrawRevisionCommand,
} from '@koinos/core';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { requireAuth } from '../plugins/auth.js';
import type { RouteRegistrar } from './types.js';

const IdParams = z.object({ id: Uuid });
const either = { auth: 'either' as const };

/** Decision routes (06 Decisions). Role-gated, so no `controlGeneration`. */
export const decisionRoutes: RouteRegistrar = (zodApp, { db }) => {
  const app = zodApp.withTypeProvider<ZodTypeProvider>();

  app.get(
    '/rooms/:id/decisions',
    { config: either, schema: { params: IdParams } },
    async (req) => ({ items: await listRoomDecisions(db, requireAuth(req).actor, req.params.id) }),
  );

  app.get('/decisions/:id', { config: either, schema: { params: IdParams } }, async (req) =>
    getDecision(db, requireAuth(req).actor, req.params.id),
  );

  app.post(
    '/rooms/:id/decisions',
    { config: either, schema: { params: IdParams, body: ProposeDecisionBody } },
    async (req, reply) => {
      const out = await proposeDecisionCommand(db, requireAuth(req).actor, req.params.id, req.body);
      return reply.code(out.status).send(out.body);
    },
  );

  app.post(
    '/decision-revisions/:id/approve',
    { config: either, schema: { params: IdParams, body: DecideBody } },
    async (req, reply) => {
      const out = await approveRevisionCommand(db, requireAuth(req).actor, req.params.id, req.body);
      return reply.code(out.status).send(out.body);
    },
  );

  app.post(
    '/decision-revisions/:id/reject',
    { config: either, schema: { params: IdParams, body: RevisionCommandBody } },
    async (req, reply) => {
      const out = await rejectRevisionCommand(db, requireAuth(req).actor, req.params.id, req.body);
      return reply.code(out.status).send(out.body);
    },
  );

  app.post(
    '/decision-revisions/:id/withdraw',
    { config: either, schema: { params: IdParams, body: RevisionCommandBody } },
    async (req, reply) => {
      const out = await withdrawRevisionCommand(
        db,
        requireAuth(req).actor,
        req.params.id,
        req.body,
      );
      return reply.code(out.status).send(out.body);
    },
  );
};
