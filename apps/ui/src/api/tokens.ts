import {
  CreatePatReplay,
  CreatePatResult,
  PatListDto,
  type CreatePatBody,
} from '@koinos/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useApiClient } from './context.js';

const KEY = ['tokens'] as const;

/** `GET /tokens`: metadata only, never a secret. */
export function usePats() {
  const client = useApiClient();
  return useQuery({
    queryKey: KEY,
    queryFn: () => client.call({ method: 'GET', path: '/tokens', schema: PatListDto }),
  });
}

/** `POST /tokens`. The secret is in the mutation result only; it is never put in the query cache. */
export function useCreatePat() {
  const client = useApiClient();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: CreatePatBody) =>
      client.call<{ token?: string; mcpUrl: string }>({
        method: 'POST',
        path: '/tokens',
        // A replay has no `token`; the first form that fits wins.
        schema: {
          parse: (d) => {
            const full = CreatePatResult.safeParse(d);
            return full.success ? full.data : CreatePatReplay.parse(d);
          },
        },
        body,
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: KEY }),
  });
}

export function useRevokePat() {
  const client = useApiClient();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { id: string; commandKey: string }) =>
      client.call({
        method: 'DELETE',
        path: `/tokens/${v.id}`,
        schema: null,
        body: { commandKey: v.commandKey },
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: KEY }),
  });
}
