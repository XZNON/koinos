import { PutWorkspaceSettingsBody, SpaceProposalCommandBody, Uuid } from '@koinos/contracts';
import {
  approveSpaceProposalCommand,
  declineSpaceProposalCommand,
  getWorkspaceSettings,
  listRoomSpaceProposals,
  putWorkspaceSettingsCommand,
} from '@koinos/core';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { requireAuth } from '../plugins/auth.js';
import type { RouteRegistrar } from './types.js';

const IdParams = z.object({ id: Uuid });
const either = { auth: 'either' as const };

/** Agent-proposed spaces and the workspace setting (06 Space proposals, D25). */
export const spaceRoutes: RouteRegistrar = (zodApp, { db }) => {
  const app = zodApp.withTypeProvider<ZodTypeProvider>();

  app.get('/workspace/settings', { config: either }, async (req) =>
    getWorkspaceSettings(db, requireAuth(req).actor),
  );

  app.put(
    '/workspace/settings',
    { config: either, schema: { body: PutWorkspaceSettingsBody } },
    async (req, reply) => {
      const out = await putWorkspaceSettingsCommand(db, requireAuth(req).actor, req.body);
      return reply.code(out.status).send(out.body);
    },
  );

  app.get(
    '/rooms/:id/space-proposals',
    { config: either, schema: { params: IdParams } },
    async (req) => ({
      items: await listRoomSpaceProposals(db, requireAuth(req).actor, req.params.id),
    }),
  );

  app.post(
    '/space-proposals/:id/approve',
    { config: either, schema: { params: IdParams, body: SpaceProposalCommandBody } },
    async (req, reply) => {
      const out = await approveSpaceProposalCommand(
        db,
        requireAuth(req).actor,
        req.params.id,
        req.body,
      );
      return reply.code(out.status).send(out.body);
    },
  );

  app.post(
    '/space-proposals/:id/decline',
    { config: either, schema: { params: IdParams, body: SpaceProposalCommandBody } },
    async (req, reply) => {
      const out = await declineSpaceProposalCommand(
        db,
        requireAuth(req).actor,
        req.params.id,
        req.body,
      );
      return reply.code(out.status).send(out.body);
    },
  );
};
