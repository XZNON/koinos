import type { EventDto } from '@koinos/contracts';
import { type QueryClient, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { type FeedListener, createFeedHub } from '../lib/room-feed.js';
import { isNotFound } from './client.js';
import { useApiClient } from './context.js';
import { invalidateControl } from './handoffs.js';

const hub = createFeedHub({ isNotFound });

/**
 * Follows the room's one shared feed poll (10 §5). The handler is called with every event the
 * feed holds when this hook mounts (`replay`) and then with each new batch. A new handler
 * identity does not resubscribe.
 */
export function useRoomFeed(roomId: string, listener: FeedListener): void {
  const client = useApiClient();
  const latest = useRef(listener);
  latest.current = listener;
  useEffect(
    () =>
      hub.subscribe(client, roomId, {
        onEvents: (events, replay) => {
          latest.current.onEvents(events, replay);
        },
        onStatus: (status) => latest.current.onStatus?.(status),
      }),
    [client, roomId],
  );
}

/**
 * What a live event refreshes (10 §5, by `subject_kind`). Panels also poll slowly as a safety
 * net, so a missed event shows within that poll; this makes the normal case prompt.
 */
export function invalidateForEvents(
  queryClient: QueryClient,
  roomId: string,
  events: readonly EventDto[],
): void {
  const kinds = new Set(events.map((event) => event.subjectKind));
  const refresh = (queryKey: readonly unknown[]) => {
    void queryClient.invalidateQueries({ queryKey });
  };
  if (kinds.has('task') || kinds.has('attempt') || kinds.has('run')) refresh(['tasks']);
  if (['artifact', 'action', 'hold', 'approval'].some((k) => kinds.has(k as never))) {
    refresh(['artifacts', roomId]);
    refresh(['artifact']);
    refresh(['action']);
  }
  if (kinds.has('decision') || kinds.has('decision_revision')) refresh(['decisions', roomId]);
  if (kinds.has('space_proposal')) refresh(['space-proposals', roomId]);
  if (kinds.has('publication')) refresh(['publications', roomId]);
  if (kinds.has('room_member') || kinds.has('room')) refresh(['room-detail', roomId]);
  if (kinds.has('handoff')) void invalidateControl(queryClient);
}

/** Refreshes the room's panels and task/draft views when a live event says they changed. */
export function useFeedInvalidation(roomId: string): void {
  const queryClient = useQueryClient();
  useRoomFeed(roomId, {
    onEvents(events, replay) {
      if (!replay) invalidateForEvents(queryClient, roomId, events);
    },
  });
}
