import { EventsQuery } from '@koinos/contracts';
import { authorizeRoom, readEvents } from '@koinos/core';
import { requireAuth } from '../plugins/auth.js';
import { RoomParams } from './rooms.js';
import type { RouteRegistrar } from './types.js';

export const eventRoutes: RouteRegistrar = (app, { db }) => {
  // Access is re-checked on every poll (V1-09): a member who lost access gets 404.
  app.get('/rooms/:id/events', { config: { auth: 'either' } }, async (req) => {
    const { id } = RoomParams.parse(req.params);
    const query = EventsQuery.parse(req.query);
    const actor = requireAuth(req).actor;
    await authorizeRoom(db, actor, id, 'room.read');
    return readEvents(db, { workspaceId: actor.workspaceId, roomId: id, ...query });
  });
};
