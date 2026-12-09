import { CreateRoomBody, RoomsQuery, UpdateRoomBody, Uuid } from '@koinos/contracts';
import { createRoomCommand, getRoom, listRooms, updateRoomCommand } from '@koinos/core';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { requireAuth } from '../plugins/auth.js';
import type { RouteRegistrar } from './types.js';

export const RoomParams = z.object({ id: Uuid });

export const roomRoutes: RouteRegistrar = (zodApp, { db }) => {
  const app = zodApp.withTypeProvider<ZodTypeProvider>();

  app.get(
    '/rooms',
    { config: { auth: 'either' }, schema: { querystring: RoomsQuery } },
    async (req) => ({ items: await listRooms(db, requireAuth(req).actor, req.query) }),
  );

  app.post(
    '/rooms',
    { config: { auth: 'either' }, schema: { body: CreateRoomBody } },
    async (req, reply) => {
      const out = await createRoomCommand(db, requireAuth(req).actor, req.body);
      return reply.code(out.status).send(out.body);
    },
  );

  app.get(
    '/rooms/:id',
    { config: { auth: 'either' }, schema: { params: RoomParams } },
    async (req) => getRoom(db, requireAuth(req).actor, req.params.id),
  );

  app.patch(
    '/rooms/:id',
    { config: { auth: 'either' }, schema: { params: RoomParams, body: UpdateRoomBody } },
    async (req, reply) => {
      const out = await updateRoomCommand(db, requireAuth(req).actor, req.params.id, req.body);
      return reply.code(out.status).send(out.body);
    },
  );
};
