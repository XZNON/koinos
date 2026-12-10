import type { EventDto } from '@koinos/contracts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import {
  EMPTY_JUDGMENTS,
  type JudgmentState,
  activeFor,
  applyJudgmentEvents,
  hideJudgment,
} from '../judgments/feed.js';
import { nextCursor } from '../lib/merge-feed.js';
import { createPoller } from '../lib/poll.js';
import { isNotFound } from './client.js';
import { useApiClient } from './context.js';
import { useSendCommand } from './sends.js';

const judgmentsKey = (roomId: string) => ['judgments', roomId] as const;

/** The advisories showing in a room, read from the cache that `useJudgmentFeed` fills. */
export function useRoomJudgments(roomId: string): JudgmentState {
  return useQuery({
    queryKey: judgmentsKey(roomId),
    queryFn: () => EMPTY_JUDGMENTS,
    initialData: EMPTY_JUDGMENTS,
    staleTime: Infinity,
    gcTime: Infinity,
    refetchOnWindowFocus: false,
  }).data;
}

/**
 * Folds the room feed's `judgment.*` events into the cache (no new GET, 10 §Polling). Mount it
 * once per page; a provider that is down simply produces no events, so nothing shows.
 */
export function useJudgmentFeed(roomId: string): void {
  const client = useApiClient();
  const queryClient = useQueryClient();
  useEffect(() => {
    let cursor = 0;
    const pollOnce = async () => {
      for (;;) {
        const page = await client.events(roomId, cursor, 500);
        queryClient.setQueryData<JudgmentState>(judgmentsKey(roomId), (old) =>
          applyJudgmentEvents(old ?? EMPTY_JUDGMENTS, page.items as readonly EventDto[]),
        );
        cursor = nextCursor(cursor, page.items);
        if (!page.hasMore) return;
      }
    };
    const poller = createPoller({
      run: pollOnce,
      isVisible: () => document.visibilityState === 'visible',
      isNotFound,
      onStatus: () => undefined,
    });
    void pollOnce().catch(() => undefined);
    poller.start();
    return () => poller.stop();
  }, [roomId, client, queryClient]);
}

/** The active advisory of one subject, or null. */
export function useSubjectJudgment(
  roomId: string,
  kind: 'message' | 'artifact_revision' | 'task',
  subjectId: string,
) {
  return activeFor(useRoomJudgments(roomId), kind, subjectId);
}

/** Dismisses an advisory for everyone who reads the room (ruling 7). Not optimistic. */
export function useDismissJudgment(roomId: string) {
  const client = useApiClient();
  const queryClient = useQueryClient();
  return useSendCommand(async (v: { judgmentId: string }, commandKey) => {
    await client.call({
      method: 'POST',
      path: `/judgments/${encodeURIComponent(v.judgmentId)}/dismiss`,
      schema: null,
      body: { commandKey },
    });
    // Hide it now; the `judgment.dismissed` event confirms it on the next poll. Nothing else
    // changes (INV-11).
    queryClient.setQueryData<JudgmentState>(judgmentsKey(roomId), (old) =>
      hideJudgment(old ?? EMPTY_JUDGMENTS, v.judgmentId),
    );
  }, []);
}
