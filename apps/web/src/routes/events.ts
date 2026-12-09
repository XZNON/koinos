import { EventsQuery } from '@koinos/contracts';
import { authorizeRoom, readEvents } from '@koinos/core';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { requireAuth } from '../plugins/auth.js';
import { RoomParams } from './rooms.js';
import type { RouteRegistrar } from './types.js';

export const eventRoutes: RouteRegistrar = (zodApp, { db }) => {
  const app = zodApp.withTypeProvider<ZodTypeProvider>();

  // Access is re-checked on every poll (V1-09): a member who lost access gets 404.
  app.get(
    '/rooms/:id/events',
    { config: { auth: 'either' }, schema: { params: RoomParams, querystring: EventsQuery } },
    async (req) => {
      const { id } = req.params;
      const actor = requireAuth(req).actor;
      await authorizeRoom(db, actor, id, 'room.read');
      return readEvents(db, { workspaceId: actor.workspaceId, roomId: id, ...req.query });
    },
  );
};
