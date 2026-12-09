import { Uuid } from '@koinos/contracts';
import { getRoom } from '@koinos/core';
import { z } from 'zod';
import { requireAuth } from '../plugins/auth.js';
import type { RouteRegistrar } from './types.js';

export const RoomParams = z.object({ id: Uuid });

export const roomRoutes: RouteRegistrar = (app, { db }) => {
  app.get('/rooms/:id', { config: { auth: 'either' } }, async (req) => {
    const { id } = RoomParams.parse(req.params);
    return getRoom(db, requireAuth(req).actor, id);
  });
};
