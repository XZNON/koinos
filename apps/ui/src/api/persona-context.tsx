import { createContext, useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { PersonaStore } from './persona-store.js';

/** Set only in the Forge build; standalone keeps the persona in the cookie session. */
export const PersonaStoreContext = createContext<PersonaStore | null>(null);

/** Refetches everything when the Forge persona changes, including a server-side reset on a 404. */
export function PersonaRefetch({ store }: { store: PersonaStore }) {
  const queryClient = useQueryClient();
  useEffect(
    () => store.subscribe(() => void queryClient.invalidateQueries()),
    [store, queryClient],
  );
  return null;
}
