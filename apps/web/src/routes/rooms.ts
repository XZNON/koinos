import { Uuid } from '@koinos/contracts';
import { getRoom } from '@koinos/core';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { requireAuth } from '../plugins/auth.js';
import type { RouteRegistrar } from './types.js';

export const RoomParams = z.object({ id: Uuid });

export const roomRoutes: RouteRegistrar = (zodApp, { db }) => {
  const app = zodApp.withTypeProvider<ZodTypeProvider>();

  app.get(
    '/rooms/:id',
    { config: { auth: 'either' }, schema: { params: RoomParams } },
    async (req) => getRoom(db, requireAuth(req).actor, req.params.id),
  );
};
