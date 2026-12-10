import { HandoffDto, type OfferHandoffBody } from '@koinos/contracts';
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useRef } from 'react';
import { createCommandKeys } from '../lib/command-key.js';
import type { ApiClient } from './client.js';
import { useApiClient } from './context.js';
import { queryPollMs } from '../lib/poll.js';
import { homeKey, principalsKey } from './places.js';

const enc = encodeURIComponent;

export const handoffKey = (id: string) => ['handoff', id] as const;

/** Typed calls for the handoff routes (06 §Handoffs). Every command carries a `commandKey` (INV-24). */
export const handoffsApi = (client: ApiClient) => ({
  get: (id: string) =>
    client.call({ method: 'GET', path: `/handoffs/${enc(id)}`, schema: HandoffDto }),
  offer: (body: OfferHandoffBody) =>
    client.call({ method: 'POST', path: '/handoffs', schema: HandoffDto, body }),
  accept: (id: string, body: { commandKey: string; expectedGeneration: number }) =>
    client.call({ method: 'POST', path: `/handoffs/${enc(id)}/accept`, schema: HandoffDto, body }),
  decide: (id: string, verb: 'decline' | 'cancel' | 'return' | 'revoke', commandKey: string) =>
    client.call({
      method: 'POST',
      path: `/handoffs/${enc(id)}/${verb}`,
      schema: HandoffDto,
      body: { commandKey },
    }),
  /** "Cancel running work" (Q15): the existing stop route, one live attempt at a time. */
  stopAttempt: (taskId: string, attemptNo: number, commandKey: string) =>
    client.call({
      method: 'POST',
      path: `/tasks/${enc(taskId)}/stop`,
      schema: { parse: (data: unknown) => data },
      body: { commandKey, attemptNo },
    }),
});

/**
 * A control change touches the room header, the task page, Home and the send cards of the target
 * (10 §5: a `handoff` event refreshes the header), so every one of them reloads.
 */
export async function invalidateControl(queryClient: QueryClient): Promise<void> {
  await Promise.all(
    [
      ['room-detail'],
      ['tasks'],
      ['handoff'],
      ['artifacts'],
      ['artifact'],
      ['action'],
      homeKey,
      principalsKey,
    ].map((queryKey) => queryClient.invalidateQueries({ queryKey })),
  );
}

export function useHandoff(id: string) {
  const client = useApiClient();
  return useQuery({
    queryKey: handoffKey(id),
    queryFn: () => handoffsApi(client).get(id),
    retry: false,
    refetchInterval: queryPollMs(5_000),
  });
}

/**
 * One handoff command. The `commandKey` is reused while the same payload is retried (INV-24); a
 * changed generation is a new payload, so a retry after "Control changed" gets a new key.
 */
export function useHandoffCommand<I>(
  run: (api: ReturnType<typeof handoffsApi>, commandKey: string, input: I) => Promise<unknown>,
) {
  const client = useApiClient();
  const queryClient = useQueryClient();
  const keys = useRef(createCommandKeys());
  return useMutation({
    mutationFn: (input: I) =>
      run(handoffsApi(client), keys.current.keyFor(JSON.stringify(input)), input),
    onSuccess: () => {
      keys.current.complete();
    },
    // A stale generation or any other failure also reloads what the server now says.
    onSettled: () => invalidateControl(queryClient),
  });
}
