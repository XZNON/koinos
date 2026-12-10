import type { MessageDto } from '@koinos/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { createCommandKeys } from '../lib/command-key.js';
import { mergeBySeq, nextCursor } from '../lib/merge-feed.js';
import { type PollStatus, createPoller } from '../lib/poll.js';
import { roomView } from '../lib/room-view.js';
import { isNotFound } from './client.js';
import { useApiClient } from './context.js';
import { invalidateControl } from './handoffs.js';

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

  useEffect(() => {
    if (!ready) return;
    let cursor = startSeq;
    const poller = createPoller({
      run: async () => {
        for (;;) {
          const page = await client.events(roomId, cursor);
          if (page.items.some((event) => event.subjectKind === 'message')) {
            const list = await client.messages(roomId, { limit: 200 });
            queryClient.setQueryData<MessageDto[]>(messagesKey(roomId), (old) =>
              mergeBySeq(old ?? [], list.items),
            );
          }
          // 10 §5: a `handoff` event refreshes the header (control bar, composer hint, task page).
          if (page.items.some((event) => event.subjectKind === 'handoff')) {
            void invalidateControl(queryClient);
          }
          cursor = nextCursor(cursor, page.items);
          if (!page.hasMore) return;
        }
      },
      isVisible: () => document.visibilityState === 'visible',
      isNotFound,
      onStatus: setPollStatus,
    });
    poller.start();
    return () => {
      poller.stop();
    };
  }, [ready, startSeq, roomId, client, queryClient]);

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
