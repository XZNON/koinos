import { HoldDto, listOf, PublicationDto } from '@koinos/contracts';
import { useQuery } from '@tanstack/react-query';
import { useApiClient } from './context.js';
import { queryPollMs } from '../lib/poll.js';
import { actionKey, useSendCommand } from './sends.js';

const enc = encodeURIComponent;
// The room feed invalidates these on each event (10 section 5); the poll is only a safety net.
const POLL_MS = 10_000;

export const publicationsKey = (roomId: string, direction: 'incoming' | 'outgoing') =>
  ['publications', roomId, direction] as const;

/** The room's name, from the same cache entry the room screen fills. */
export function useRoomName(roomId: string) {
  const client = useApiClient();
  return useQuery({
    queryKey: ['room', roomId],
    queryFn: () => client.getRoom(roomId),
    retry: false,
    staleTime: Infinity,
    select: (room) => room.name,
  });
}

/** Answers this room's agents asked to release (outgoing) or received (incoming), polled. */
export function usePublications(roomId: string, direction: 'incoming' | 'outgoing') {
  const client = useApiClient();
  return useQuery({
    queryKey: publicationsKey(roomId, direction),
    queryFn: async () =>
      (
        await client.call({
          method: 'GET',
          path: `/rooms/${enc(roomId)}/publications?direction=${direction}`,
          schema: listOf(PublicationDto),
        })
      ).items,
    retry: false,
    refetchInterval: queryPollMs(POLL_MS),
  });
}

export type PublicationVerb = 'release' | 'reject' | 'withdraw';

/** Release sends the exact pending body (05); reject and withdraw are role-gated. */
export function usePublicationStep(roomId: string) {
  const client = useApiClient();
  return useSendCommand(
    (v: { id: string; verb: PublicationVerb; body?: string }, commandKey) =>
      client.call({
        method: 'POST',
        path: `/publications/${enc(v.id)}/${v.verb}`,
        schema: PublicationDto,
        body: v.verb === 'release' ? { commandKey, body: v.body } : { commandKey },
      }),
    [publicationsKey(roomId, 'outgoing'), ['messages', roomId], ['action'], ['artifact']],
  );
}

/** Grants clearance on a hold; the source room's disclosure owner only. Never sends (D14). */
export function useGrantClearance(actionId: string) {
  const client = useApiClient();
  return useSendCommand(
    (v: { holdId: string }, commandKey) =>
      client.call({
        method: 'POST',
        path: `/holds/${enc(v.holdId)}/grant-clearance`,
        schema: HoldDto,
        body: { commandKey },
      }),
    [actionKey(actionId), ['artifact']],
  );
}
