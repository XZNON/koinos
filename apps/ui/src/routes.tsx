import { Navigate, createBrowserRouter } from 'react-router';
import { Shell } from './shell/Shell.js';
import { Home } from './screens/Home.js';
import { Invite } from './screens/Invite.js';
import { Login } from './screens/Login.js';
import { NotFound } from './screens/NotFound.js';
import { Room } from './screens/Room.js';

// Append-only registry: each slice adds its screens here (11, shared-file rules).
export const router = createBrowserRouter([
  { path: '/login', element: <Login /> },
  { path: '/invite', element: <Invite /> },
  {
    element: <Shell />,
    children: [
      { path: '/', element: <Navigate to="/home" replace /> },
      { path: '/home', element: <Home /> },
      { path: '/rooms/:roomId', element: <Room /> },
      { path: '*', element: <NotFound /> },
    ],
  },
]);
