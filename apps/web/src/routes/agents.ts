import {
  CommandBody,
  CreateAgentBody,
  CreateHouseAgentBody,
  SetAgentRoomsBody,
  UpdateAgentBody,
  Uuid,
} from '@koinos/contracts';
import {
  createHouseAgentCommand,
  createRoomAgentCommand,
  getAgent,
  listAgentTemplates,
  listRoomAgents,
  retireAgentCommand,
  setAgentRoomsCommand,
  updateAgentCommand,
} from '@koinos/core';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { requireAuth } from '../plugins/auth.js';
import type { RouteRegistrar } from './types.js';

const IdParams = z.object({ id: Uuid });
const AgentParams = z.object({ principalId: Uuid });

export const agentRoutes: RouteRegistrar = (zodApp, { db, selectableRoutes }) => {
  const app = zodApp.withTypeProvider<ZodTypeProvider>();

  app.get('/agent-templates', { config: { auth: 'either' } }, async () =>
    listAgentTemplates(selectableRoutes),
  );

  app.get(
    '/agents/:principalId',
    { config: { auth: 'either' }, schema: { params: AgentParams } },
    async (req) => getAgent(db, requireAuth(req).actor, req.params.principalId),
  );

  app.get(
    '/rooms/:id/agents',
    { config: { auth: 'either' }, schema: { params: IdParams } },
    async (req) => listRoomAgents(db, requireAuth(req).actor, req.params.id),
  );

  app.post(
    '/rooms/:id/agents',
    { config: { auth: 'either' }, schema: { params: IdParams, body: CreateAgentBody } },
    async (req, reply) => {
      const out = await createRoomAgentCommand(
        db,
        requireAuth(req).actor,
        req.params.id,
        req.body,
        selectableRoutes,
      );
      return reply.code(out.status).send(out.body);
    },
  );

  app.post(
    '/houses/:id/agents',
    { config: { auth: 'either' }, schema: { params: IdParams, body: CreateHouseAgentBody } },
    async (req, reply) => {
      const out = await createHouseAgentCommand(
        db,
        requireAuth(req).actor,
        req.params.id,
        req.body,
        selectableRoutes,
      );
      return reply.code(out.status).send(out.body);
    },
  );

  app.put(
    '/agents/:principalId/rooms',
    { config: { auth: 'either' }, schema: { params: AgentParams, body: SetAgentRoomsBody } },
    async (req, reply) => {
      const out = await setAgentRoomsCommand(
        db,
        requireAuth(req).actor,
        req.params.principalId,
        req.body,
      );
      return reply.code(out.status).send(out.body);
    },
  );

  app.patch(
    '/agents/:principalId',
    { config: { auth: 'either' }, schema: { params: AgentParams, body: UpdateAgentBody } },
    async (req, reply) => {
      const out = await updateAgentCommand(
        db,
        requireAuth(req).actor,
        req.params.principalId,
        req.body,
        selectableRoutes,
      );
      return reply.code(out.status).send(out.body);
    },
  );

  app.post(
    '/agents/:principalId/retire',
    { config: { auth: 'either' }, schema: { params: AgentParams, body: CommandBody } },
    async (req, reply) => {
      const out = await retireAgentCommand(
        db,
        requireAuth(req).actor,
        req.params.principalId,
        req.body.commandKey,
      );
      return reply.code(out.status).send(out.body);
    },
  );
};
