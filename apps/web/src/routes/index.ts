// Append-only registry (11, shared-file rules): each slice adds its route file here.
import { agentRoutes } from './agents.js';
import { accountLinkRoutes } from './account-links.js';
import { actionRoutes } from './actions.js';
import { artifactRoutes } from './artifacts.js';
import { authRoutes } from './auth.js';
import { decisionRoutes } from './decisions.js';
import { demoRoutes } from './demo.js';
import { holdRoutes } from './holds.js';
import { clearanceRoutes } from './clearance.js';
import { publicationRoutes } from './publications.js';
import { eventRoutes } from './events.js';
import { invitationRoutes } from './invitations.js';
import { jiraRoutes } from './jira.js';
import { judgmentRoutes } from './judgments.js';
import { houseRoutes } from './houses.js';
import { memberRoutes } from './members.js';
import { messageRoutes } from './messages.js';
import { provenanceRoutes } from './provenance.js';
import { replyRequestRoutes } from './reply-requests.js';
import { opsRoutes } from './ops.js';
import { presenceRoutes } from './presence.js';
import { homeRoutes } from './home.js';
import { handoffRoutes } from './handoffs.js';
import { notificationRoutes } from './notifications.js';
import { principalRoutes } from './principals.js';
import { roomRoutes } from './rooms.js';
import { runRoutes } from './runs.js';
import { spaceRoutes } from './spaces.js';
import { taskRoutes } from './tasks.js';
import { tokenRoutes } from './tokens.js';
import type { RouteRegistrar } from './types.js';

export const API_ROUTES: readonly RouteRegistrar[] = [
  authRoutes,
  invitationRoutes,
  roomRoutes,
  messageRoutes,
  eventRoutes,
  replyRequestRoutes,
  provenanceRoutes,
  houseRoutes,
  memberRoutes,
  principalRoutes,
  presenceRoutes,
  accountLinkRoutes,
  jiraRoutes,
  notificationRoutes,
  homeRoutes,
  artifactRoutes,
  actionRoutes,
  decisionRoutes,
  holdRoutes,
  clearanceRoutes,
  publicationRoutes,
  taskRoutes,
  handoffRoutes,
  opsRoutes,
  runRoutes,
  judgmentRoutes,
  demoRoutes,
  tokenRoutes,
  agentRoutes,
  spaceRoutes,
];

export type { RouteDeps, RouteRegistrar } from './types.js';
