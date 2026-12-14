import { type EventDto, type MessageDto, ProvenanceDto, ReplyRequestDto } from '@koinos/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef } from 'react';
import {
  type RequestMap,
  applyReplyEvents,
  applyRequest,
  requestsByMessage,
} from '../chat/reply-state.js';
import { createCommandKeys } from '../lib/command-key.js';
import { mergeBySeq } from '../lib/merge-feed.js';
import { useApiClient } from './context.js';

import { useRoomFeed } from './room-feed.js';
const enc = encodeURIComponent;
const requestsKey = (roomId: string) => ['reply-requests', roomId] as const;
const provenanceKey = (messageId: string) => ['provenance', messageId] as const;
/** The chat's own cache key (see `useRoomChat`). */
const messagesKey = (roomId: string) => ['messages', roomId] as const;

const EMPTY: RequestMap = new Map();

/**
 * Reply-request chips for a room. There is no list route, so the chips are rebuilt from the
 * room's feed (`reply_request.<state>` events carry the DTO, ruling 10) read from the start and
 * then polled. `run.*` events refresh any open "Why?" panel.
 */
export function useReplyRequests(roomId: string) {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: requestsKey(roomId),
    queryFn: () => EMPTY,
    initialData: EMPTY,
    staleTime: Infinity,
    gcTime: Infinity,
    refetchOnWindowFocus: false,
  });

  // Folds the room's one shared feed poll (lib/room-feed.ts); replayed history rebuilds the chips.
  useRoomFeed(roomId, {
    onEvents(events: readonly EventDto[]) {
      queryClient.setQueryData<RequestMap>(requestsKey(roomId), (old) =>
        applyReplyEvents(old ?? EMPTY, events),
      );
      if (events.some((e) => e.kind.startsWith('run.'))) {
        void queryClient.invalidateQueries({ queryKey: ['provenance'] });
      }
    },
  });

  return requestsByMessage(query.data);
}

/** Puts requests from a response into the chip map; a later feed event with a higher seq wins. */
function seedRequests(
  queryClient: ReturnType<typeof useQueryClient>,
  roomId: string,
  requests: readonly ReplyRequestDto[],
) {
  queryClient.setQueryData<RequestMap>(requestsKey(roomId), (old) => {
    let map = old ?? EMPTY;
    for (const request of requests) map = applyRequest(map, request, map.get(request.id)?.seq ?? 0);
    return map;
  });
}

export interface ChatPost {
  body: string;
  addressedIds: string[];
  aboutRoomId?: string;
  /** Answers a thread (the `request_input` question): the reply posts with this root only (R3). */
  threadRootId?: string;
  /** The composer queue owns its key: one per queued message, kept across retries (INV-24). */
  commandKey?: string;
}

/** Posts one message with its addressed agents. The `commandKey` is reused while the same post is retried (INV-24). Not optimistic. */
export function usePostChatMessage(roomId: string) {
  const client = useApiClient();
  const queryClient = useQueryClient();
  const keys = useRef(createCommandKeys());
  return useMutation({
    mutationFn: ({ commandKey, ...post }: ChatPost) =>
      client.postMessage(roomId, {
        commandKey: commandKey ?? keys.current.keyFor(JSON.stringify(post)),
        ...post,
      }),
    onSuccess: (result) => {
      keys.current.complete();
      queryClient.setQueryData<MessageDto[]>(messagesKey(roomId), (old) =>
        mergeBySeq(old ?? [], [result.message]),
      );
      seedRequests(queryClient, roomId, result.replyRequests);
    },
  });
}

/** `POST /reply-requests/:id/cancel|retry`. Retry returns a new request for the same message. */
export function useReplyRequestAction(roomId: string, action: 'cancel' | 'retry') {
  const client = useApiClient();
  const queryClient = useQueryClient();
  const keys = useRef(createCommandKeys());
  return useMutation({
    mutationFn: (requestId: string) =>
      client.call({
        method: 'POST',
        path: `/reply-requests/${enc(requestId)}/${action}`,
        schema: ReplyRequestDto,
        body: { commandKey: keys.current.keyFor(requestId) },
      }),
    onSuccess: (dto) => {
      keys.current.complete();
      seedRequests(queryClient, roomId, [dto]);
    },
  });
}

/** "Why?": the run's manifest sources the viewer may read, plus the hidden count (INV-04). */
export function useProvenance(messageId: string, enabled: boolean) {
  const client = useApiClient();
  return useQuery({
    queryKey: provenanceKey(messageId),
    enabled,
    queryFn: () =>
      client.call({
        method: 'GET',
        path: `/messages/${enc(messageId)}/provenance`,
        schema: ProvenanceDto,
      }),
    retry: false,
    refetchOnWindowFocus: false,
  });
}
