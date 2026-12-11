import { Navigate, type RouteObject } from 'react-router';
import { Help } from './help/Help.js';
import { Shell } from './shell/Shell.js';
import { ActionRedirect } from './screens/ActionRedirect.js';
import { Draft } from './screens/Draft.js';
import { Admin } from './screens/Admin.js';
import { HandoffOffer } from './screens/HandoffOffer.js';
import { Home } from './screens/Home.js';
import { House } from './screens/House.js';
import { Inbox } from './screens/Inbox.js';
import { Invite } from './screens/Invite.js';
import { Link } from './screens/Link.js';
import { Login } from './screens/Login.js';
import { NotFound } from './screens/NotFound.js';
import { ResetPassword } from './screens/ResetPassword.js';
import { Room } from './screens/Room.js';
import { Task } from './screens/Task.js';
import { Settings } from './screens/Settings.js';

/** A top-level route; `standaloneOnly` routes are left out of the Forge table (10 §6). */
export type AppRoute = RouteObject & { standaloneOnly?: boolean };

// Append-only registry: each slice adds its screens here (11, shared-file rules).
export const routeTable: AppRoute[] = [
  { path: '/login', element: <Login />, standaloneOnly: true },
  { path: '/invite', element: <Invite />, standaloneOnly: true },
  { path: '/reset', element: <ResetPassword />, standaloneOnly: true },
  { path: '/link', element: <Link />, standaloneOnly: true },
  {
    element: <Shell />,
    children: [
      { path: '/', element: <Navigate to="/home" replace /> },
      { path: '/home', element: <Home /> },
      { path: '/rooms/:roomId', element: <Room /> },
      { path: '/tasks/:taskId', element: <Task /> },
      { path: '/handoffs/:handoffId', element: <HandoffOffer /> },
      { path: '/rooms/:roomId/artifacts/:artifactId', element: <Draft /> },
      { path: '/actions/:actionId', element: <ActionRedirect /> },
      { path: '/inbox', element: <Inbox /> },
      { path: '/houses/:houseId', element: <House /> },
      { path: '/admin', element: <Admin /> },
      { path: '/settings', element: <Settings /> },
      { path: '/help', element: <Help /> },
      { path: '/help/:topic', element: <Help /> },
      { path: '*', element: <NotFound /> },
    ],
  },
];

/** The routes for one build: Forge has no login, invite, reset or link screens. */
export function appRoutes(target: 'standalone' | 'forge'): RouteObject[] {
  return routeTable
    .filter((route) => target === 'standalone' || !route.standaloneOnly)
    .map(({ standaloneOnly: _standaloneOnly, ...route }) => route);
}
