// Append-only registry (11, shared-file rules): each slice adds its route file here.
import { authRoutes } from './auth.js';
import { eventRoutes } from './events.js';
import { invitationRoutes } from './invitations.js';
import { messageRoutes } from './messages.js';
import { provenanceRoutes } from './provenance.js';
import { replyRequestRoutes } from './reply-requests.js';
import { roomRoutes } from './rooms.js';
import type { RouteRegistrar } from './types.js';

export const API_ROUTES: readonly RouteRegistrar[] = [
  authRoutes,
  invitationRoutes,
  roomRoutes,
  messageRoutes,
  eventRoutes,
  replyRequestRoutes,
  provenanceRoutes,
];

export type { RouteDeps, RouteRegistrar } from './types.js';
