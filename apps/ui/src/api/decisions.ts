import { DecisionDto, DecisionRevisionDto, listOf, type DecideBody } from '@koinos/contracts';
import { useQuery } from '@tanstack/react-query';
import { useApiClient } from './context.js';
import { queryPollMs } from '../lib/poll.js';
import { useSendCommand } from './sends.js';

const enc = encodeURIComponent;
// The room feed invalidates these on each event (10 section 5); the poll is only a safety net.
const POLL_MS = 10_000;

export const decisionsKey = (roomId: string) => ['decisions', roomId] as const;

/** The room's decision keys with heads and revisions, polled (10 §2 `decisions` panel). */
export function useRoomDecisions(roomId: string) {
  const client = useApiClient();
  return useQuery({
    queryKey: decisionsKey(roomId),
    queryFn: async () =>
      (
        await client.call({
          method: 'GET',
          path: `/rooms/${enc(roomId)}/decisions`,
          schema: listOf(DecisionDto),
        })
      ).items,
    retry: false,
    refetchInterval: queryPollMs(POLL_MS),
  });
}

export interface ProposeVars {
  key: string;
  value: string;
  rationale: string;
  sourceMessageIds: string[];
  /** The approved head the proposer saw; 0 for a new key. */
  expectedHeadRevNo: number;
  releaseScope: 'room' | 'house';
}

/** Records a decision proposal; an existing key's head is sent as `expectedHeadRevNo`. */
export function useProposeDecision(roomId: string) {
  const client = useApiClient();
  return useSendCommand(
    (v: ProposeVars, commandKey) =>
      client.call({
        method: 'POST',
        path: `/rooms/${enc(roomId)}/decisions`,
        schema: DecisionRevisionDto,
        body: { ...v, commandKey },
      }),
    [decisionsKey(roomId)],
  );
}

export type RevisionVerb = 'approve' | 'reject' | 'withdraw';

export function useDecideRevision(roomId: string) {
  const client = useApiClient();
  return useSendCommand(
    (v: { revisionId: string; verb: RevisionVerb; expectedHeadRevNo: number }, commandKey) => {
      const body: Pick<DecideBody, 'commandKey'> & Partial<DecideBody> = { commandKey };
      if (v.verb === 'approve') body.expectedHeadRevNo = v.expectedHeadRevNo;
      return client.call({
        method: 'POST',
        path: `/decision-revisions/${enc(v.revisionId)}/${v.verb}`,
        schema: DecisionRevisionDto,
        body,
      });
    },
    // Approving stales drafts and holds sends, so those caches refresh too.
    [decisionsKey(roomId), ['artifacts', roomId], ['artifact'], ['action']],
  );
}
