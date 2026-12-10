import { OpsSummaryDto } from '@koinos/contracts';
import { useQuery } from '@tanstack/react-query';
import { useApiClient } from './context.js';

/** `GET /ops/summary`; loaded on open and on refresh only, no polling (10 §2). */
export function useOpsSummary() {
  const client = useApiClient();
  return useQuery({
    queryKey: ['ops', 'summary'],
    queryFn: () => client.call({ method: 'GET', path: '/ops/summary', schema: OpsSummaryDto }),
    retry: false,
    refetchInterval: false,
    refetchOnWindowFocus: false,
  });
}
