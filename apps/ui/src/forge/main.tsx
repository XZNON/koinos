import { invokeRemote, view } from '@forge/bridge';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { RouterProvider, createMemoryRouter } from 'react-router';
import { ApiClientContext } from '../api/context.js';
import { createForgeClient } from '../api/forge-client.js';
import { PersonaRefetch, PersonaStoreContext } from '../api/persona-context.js';
import { createPersonaStore } from '../api/persona-store.js';
import { appRoutes } from '../routes.js';
import { initTheme } from '../theme/index.js';
import '../styles.css';
import { pathOf, syncHistory } from './history.js';

async function start() {
  initTheme();
  const history = await view.createHistory();
  const router = createMemoryRouter(appRoutes('forge'), {
    initialEntries: [pathOf(history.location)],
  });
  syncHistory(router, history);
  const persona = createPersonaStore();
  const client = createForgeClient((input) => invokeRemote(input), persona);
  const queryClient = new QueryClient();

  const root = document.getElementById('root');
  if (!root) throw new Error('#root is missing');
  createRoot(root).render(
    <StrictMode>
      <ApiClientContext.Provider value={client}>
        <QueryClientProvider client={queryClient}>
          <PersonaStoreContext.Provider value={persona}>
            <PersonaRefetch store={persona} />
            <RouterProvider router={router} />
          </PersonaStoreContext.Provider>
        </QueryClientProvider>
      </ApiClientContext.Provider>
    </StrictMode>,
  );
}

void start();
