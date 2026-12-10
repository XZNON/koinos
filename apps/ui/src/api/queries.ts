import type { MessageDto } from '@koinos/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState } from 'react';
import { createRefetchGate } from '../lib/refetch-gate.js';
import { createCommandKeys } from '../lib/command-key.js';
import { mergeBySeq } from '../lib/merge-feed.js';
import type { PollStatus } from '../lib/poll.js';
import { roomView } from '../lib/room-view.js';
import { isNotFound } from './client.js';
import { useApiClient } from './context.js';
import { useFeedInvalidation, useRoomFeed } from './room-feed.js';

export const sessionKey = ['session'] as const;
const roomKey = (roomId: string) => ['room', roomId] as const;
const messagesKey = (roomId: string) => ['messages', roomId] as const;

export function useSession() {
  const client = useApiClient();
  return useQuery({
    queryKey: sessionKey,
    queryFn: () => client.session(),
    retry: false,
    refetchOnWindowFocus: false,
  });
}

/**
 * A room's chat: the room, its messages, and the 2 s feed poll (10 §5). The feed says which
 * messages exist; the messages come from the messages route and are merged by seq.
 */
export function useRoomChat(roomId: string) {
  const client = useApiClient();
  const queryClient = useQueryClient();
  const [pollStatus, setPollStatus] = useState<PollStatus>('live');

  const room = useQuery({
    queryKey: roomKey(roomId),
    queryFn: () => client.getRoom(roomId),
    retry: false,
    staleTime: Infinity,
    refetchOnWindowFocus: false,
  });
  const startSeq = room.data?.lastSeq;
  const messages = useQuery({
    queryKey: messagesKey(roomId),
    enabled: room.isSuccess,
    queryFn: async () => mergeBySeq([], (await client.messages(roomId, { limit: 200 })).items),
    retry: false,
    staleTime: Infinity,
    refetchOnWindowFocus: false,
  });
  const ready = startSeq !== undefined && messages.isSuccess;

  // The room's one shared feed poll (lib/room-feed.ts) says which messages exist; they come from
  // the messages route and are merged by seq. A `handoff` event refreshes the header (10 §5).
  // A message event that arrives before the first load finishes is remembered, then read once ready.
  const gate = useMemo(
    () =>
      createRefetchGate(() => {
        void client
          .messages(roomId, { limit: 200 })
          .then((list) => {
            queryClient.setQueryData<MessageDto[]>(messagesKey(roomId), (old) =>
              mergeBySeq(old ?? [], list.items),
            );
          })
          .catch(() => undefined);
      }),
    [client, queryClient, roomId],
  );
  useEffect(() => {
    gate.setReady(ready);
  }, [gate, ready]);
  useRoomFeed(roomId, {
    onEvents(events) {
      if (events.some((event) => event.seq > (startSeq ?? 0) && event.subjectKind === 'message')) {
        gate.signal();
      }
    },
    onStatus: setPollStatus,
  });
  useFeedInvalidation(roomId);

  const view = roomView({
    roomNotFound: isNotFound(room.error),
    messagesNotFound: isNotFound(messages.error),
    roomFailed: room.isError,
    messagesFailed: messages.isError,
    loading: room.isPending || (room.isSuccess && messages.isPending),
    pollStatus,
  });
  return {
    room: room.data,
    messages: messages.data ?? [],
    view,
    reconnecting: pollStatus === 'reconnecting',
  };
}

/** Posts one message. The `commandKey` is reused while the same text is retried (INV-24). */
export function usePostMessage(roomId: string) {
  const client = useApiClient();
  const queryClient = useQueryClient();
  const keys = useRef(createCommandKeys());
  return useMutation({
    mutationFn: (body: string) =>
      client.postMessage(roomId, { commandKey: keys.current.keyFor(body), body }),
    onSuccess: (result) => {
      keys.current.complete();
      queryClient.setQueryData<MessageDto[]>(messagesKey(roomId), (old) =>
        mergeBySeq(old ?? [], [result.message]),
      );
    },
  });
}

/**
 * One Jira issue read under the viewer's own authority (09 §3.1). The result is held in memory
 * only for the current view and never persisted.
 */
export function useJiraIssue(key: string) {
  const client = useApiClient();
  return useQuery({
    queryKey: ['jira-issue', key] as const,
    queryFn: () => client.jiraIssue(key),
    retry: false,
    refetchOnWindowFocus: false,
    gcTime: 0,
  });
}
