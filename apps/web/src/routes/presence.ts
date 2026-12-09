import { authorizeRoom, principalRefs } from '@koinos/core';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { requireAuth } from '../plugins/auth.js';
import { RoomParams } from './rooms.js';
import type { RouteRegistrar } from './types.js';

// Presence is in-memory and per process (06): never persisted, empty after a restart.
export const presenceRoutes: RouteRegistrar = (zodApp, { db, presence }) => {
  const app = zodApp.withTypeProvider<ZodTypeProvider>();

  app.get(
    '/rooms/:id/presence',
    { config: { auth: 'either' }, schema: { params: RoomParams } },
    async (req) => {
      const { actor } = requireAuth(req);
      await authorizeRoom(db, actor, req.params.id, 'room.read');
      const refs = await principalRefs(db, actor.workspaceId, presence.present(req.params.id));
      return { present: [...refs.values()] };
    },
  );

  // A heartbeat has no commandKey (06 Conventions exception).
  app.post(
    '/rooms/:id/presence',
    { config: { auth: 'either' }, schema: { params: RoomParams } },
    async (req, reply) => {
      const { actor } = requireAuth(req);
      await authorizeRoom(db, actor, req.params.id, 'room.read');
      presence.beat(req.params.id, actor.principalId);
      return reply.code(204).send();
    },
  );
};
