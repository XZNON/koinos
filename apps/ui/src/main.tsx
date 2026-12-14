import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { RouterProvider, createBrowserRouter } from 'react-router';
import { createFetchClient } from './api/client.js';
import { ApiClientContext } from './api/context.js';
import { appRoutes } from './routes.js';
import { initTheme } from './theme/index.js';
import './styles.css';

initTheme();
const router = createBrowserRouter(appRoutes('standalone'));
const queryClient = new QueryClient();
const client = createFetchClient();

const root = document.getElementById('root');
if (!root) throw new Error('#root is missing');
createRoot(root).render(
  <StrictMode>
    <ApiClientContext.Provider value={client}>
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </ApiClientContext.Provider>
  </StrictMode>,
);
