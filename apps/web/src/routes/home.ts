import { getHome } from '@koinos/core';
import { requireAuth } from '../plugins/auth.js';
import type { RouteRegistrar } from './types.js';

export const homeRoutes: RouteRegistrar = (app, { db }) => {
  app.get('/home', { config: { auth: 'either' } }, async (req) =>
    getHome(db, requireAuth(req).actor),
  );
};
