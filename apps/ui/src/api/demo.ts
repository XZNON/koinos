import { DemoSetupDto, PersonaListDto, SessionDto } from '@koinos/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useContext, useRef } from 'react';
import { createCommandKeys } from '../lib/command-key.js';
import { useApiClient } from './context.js';
import { PersonaStoreContext } from './persona-context.js';
import { sessionKey, useSession } from './queries.js';

/** `GET /demo/personas`, only while the server says the switcher is available (INV-29). */
export function usePersonas() {
  const client = useApiClient();
  const session = useSession();
  return useQuery({
    queryKey: ['demo', 'personas'],
    enabled: session.data?.personaSwitchAvailable === true,
    queryFn: () => client.call({ method: 'GET', path: '/demo/personas', schema: PersonaListDto }),
    retry: false,
    refetchOnWindowFocus: false,
  });
}

/** Queued sends wait while this mutation is pending: the cached session may name the old actor. */
export const ACT_AS_KEY = ['demo', 'act-as'] as const;

/**
 * Acting as a persona (10 §7). Standalone re-points the cookie session with `POST /demo/act-as`;
 * Forge keeps the persona in memory and sends the header. Either way every query is refetched.
 */

export function useActAs() {
  const client = useApiClient();
  const store = useContext(PersonaStoreContext);
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: ACT_AS_KEY,
    mutationFn: async (principalId: string | null) => {
      if (store) {
        store.set(principalId);
        return null;
      }
      return client.call({
        method: 'POST',
        path: '/demo/act-as',
        schema: SessionDto,
        body: { principalId },
      });
    },
    onSettled: async (next) => {
      if (next) queryClient.setQueryData(sessionKey, next);
      await queryClient.invalidateQueries();
    },
  });
}

/** `POST /demo/setup`; one-way, so the caller confirms first. */
export function useSetupDemo() {
  const client = useApiClient();
  const queryClient = useQueryClient();
  const keys = useRef(createCommandKeys()).current;
  return useMutation({
    mutationFn: (issueKey: string) =>
      client.call({
        method: 'POST',
        path: '/demo/setup',
        schema: DemoSetupDto,
        body: { commandKey: keys.keyFor(issueKey), issueKey },
      }),
    onSuccess: async () => {
      keys.complete();
      await queryClient.invalidateQueries();
    },
  });
}

/** `POST /demo/faults`: arms "drop the next Jira reply". The Armed state is the caller's own (Q8). */
export function useArmFault() {
  const client = useApiClient();
  const keys = useRef(createCommandKeys()).current;
  return useMutation({
    mutationFn: () =>
      client.call({
        method: 'POST',
        path: '/demo/faults',
        schema: null,
        body: { commandKey: keys.keyFor('drop_next_jira_reply'), kind: 'drop_next_jira_reply' },
      }),
    onSuccess: () => keys.complete(),
  });
}
