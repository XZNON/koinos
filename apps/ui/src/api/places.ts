import {
  CreateInvitationResponse,
  EventPageDto,
  HomeDto,
  HouseDto,
  HouseGrantDto,
  HouseListDto,
  InvitationListDto,
  NotificationListDto,
  OpenNotificationResult,
  PrincipalListDto,
  PresenceDto,
  RoomDto,
  RoomMemberDto,
  type CreateInvitationBody,
  type CreateRoomBody,
  type EventDto,
  type NotificationDto,
  type SetGrantBody,
  type SetMemberBody,
} from '@koinos/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState } from 'react';
import { createCommandKeys } from '../lib/command-key.js';
import { createHeartbeat } from '../lib/presence.js';
import { mergeNotifications } from '../inbox/sort.js';
import { isNotFound, type ApiClient } from './client.js';
import { useApiClient } from './context.js';

const enc = encodeURIComponent;

/** Typed calls for the places and people routes (06 §Places, §Auth, §Chat). */
export const placesApi = (client: ApiClient) => ({
  home: () => client.call({ method: 'GET', path: '/home', schema: HomeDto }),
  houses: () => client.call({ method: 'GET', path: '/houses', schema: HouseListDto }),
  house: (id: string) =>
    client.call({ method: 'GET', path: `/houses/${enc(id)}`, schema: HouseDto }),
  createHouse: (body: { commandKey: string; name: string }) =>
    client.call({ method: 'POST', path: '/houses', schema: HouseDto, body }),
  setGrant: (houseId: string, principalId: string, body: SetGrantBody) =>
    client.call({
      method: 'PUT',
      path: `/houses/${enc(houseId)}/grants/${enc(principalId)}`,
      schema: HouseGrantDto,
      body,
    }),
  createRoom: (body: CreateRoomBody) =>
    client.call({ method: 'POST', path: '/rooms', schema: RoomDto, body }),
  setMember: (roomId: string, principalId: string, body: SetMemberBody) =>
    client.call({
      method: 'PUT',
      path: `/rooms/${enc(roomId)}/members/${enc(principalId)}`,
      schema: RoomMemberDto,
      body,
    }),
  removeMember: (roomId: string, principalId: string, commandKey: string) =>
    client.call({
      method: 'DELETE',
      path: `/rooms/${enc(roomId)}/members/${enc(principalId)}`,
      schema: null,
      body: { commandKey },
    }),
  principals: (query: { q?: string; roomId?: string } = {}) => {
    const qs = new URLSearchParams();
    if (query.q) qs.set('q', query.q);
    if (query.roomId) qs.set('roomId', query.roomId);
    const suffix = qs.size > 0 ? `?${qs.toString()}` : '';
    return client.call({ method: 'GET', path: `/principals${suffix}`, schema: PrincipalListDto });
  },
  invitations: () =>
    client.call({ method: 'GET', path: '/invitations', schema: InvitationListDto }),
  createInvitation: (body: CreateInvitationBody) =>
    client.call({ method: 'POST', path: '/invitations', schema: CreateInvitationResponse, body }),
  revokeInvitation: (id: string, commandKey: string) =>
    client.call({
      method: 'DELETE',
      path: `/invitations/${enc(id)}`,
      schema: null,
      body: { commandKey },
    }),
  notifications: (after?: string) =>
    client.call({
      method: 'GET',
      path: `/notifications${after ? `?after=${enc(after)}` : ''}`,
      schema: NotificationListDto,
    }),
  openNotification: (id: string, commandKey: string) =>
    client.call({
      method: 'POST',
      path: `/notifications/${enc(id)}/open`,
      schema: OpenNotificationResult,
      body: { commandKey },
    }),
  events: (roomId: string, after: number, limit = 200) =>
    client.call({
      method: 'GET',
      path: `/rooms/${enc(roomId)}/events?after=${after}&limit=${limit}`,
      schema: EventPageDto,
    }),
  presence: (roomId: string) =>
    client.call({ method: 'GET', path: `/rooms/${enc(roomId)}/presence`, schema: PresenceDto }),
  heartbeat: (roomId: string) =>
    client.call({ method: 'POST', path: `/rooms/${enc(roomId)}/presence`, schema: null }),
});

export const homeKey = ['home'] as const;
export const housesKey = ['houses'] as const;
export const houseKey = (id: string) => ['house', id] as const;
export const invitationsKey = ['invitations'] as const;
export const principalsKey = ['principals'] as const;
export const notificationsKey = ['notifications'] as const;
/** Not the chat's `['room', id]` query: refetching that would restart the chat's feed cursor. */
export const roomDetailKey = (roomId: string) => ['room-detail', roomId] as const;

export function useApi() {
  const client = useApiClient();
  return useMemo(() => placesApi(client), [client]);
}

/** Plain GET queries refetched by polling: places change rarely, so 10 s is enough (10 §5). */
const PLACES_POLL_MS = 10_000;

export function useHome() {
  const api = useApi();
  return useQuery({
    queryKey: homeKey,
    queryFn: () => api.home(),
    retry: false,
    refetchInterval: PLACES_POLL_MS,
  });
}

export function useHouses() {
  const api = useApi();
  return useQuery({
    queryKey: housesKey,
    queryFn: async () => (await api.houses()).items,
    retry: false,
    refetchInterval: PLACES_POLL_MS,
  });
}

export function useHouse(id: string) {
  const api = useApi();
  return useQuery({
    queryKey: houseKey(id),
    queryFn: () => api.house(id),
    enabled: id !== '',
    retry: false,
    refetchInterval: PLACES_POLL_MS,
  });
}

export function usePrincipals(roomId?: string) {
  const api = useApi();
  return useQuery({
    queryKey: [...principalsKey, roomId ?? null],
    queryFn: async () => (await api.principals(roomId ? { roomId } : {})).items,
    retry: false,
  });
}

/** The room with its members, for the members panel; polled so a lost role or row shows up. */
export function useRoomDetail(roomId: string) {
  const client = useApiClient();
  return useQuery({
    queryKey: roomDetailKey(roomId),
    queryFn: () => client.getRoom(roomId),
    retry: false,
    refetchInterval: PLACES_POLL_MS,
  });
}

export function useInvitations() {
  const api = useApi();
  return useQuery({
    queryKey: invitationsKey,
    queryFn: async () => (await api.invitations()).items,
    retry: false,
    refetchInterval: PLACES_POLL_MS,
  });
}

/**
 * Notifications poll every 10 s visible and 60 s hidden (10 §5). The first load takes the whole
 * list; later polls ask for ids after the newest one and merge, and the counts come from the
 * response. A seen item changes state without a new id, so a full refresh runs on `invalidate`.
 */
export function useNotifications() {
  const api = useApi();
  return useQuery({
    queryKey: notificationsKey,
    queryFn: async () => {
      const page = await api.notifications();
      return {
        items: mergeNotifications([], page.items),
        unread: page.unreadCount,
        p0: page.p0Count,
      };
    },
    retry: false,
    refetchInterval: () => (document.visibilityState === 'visible' ? 10_000 : 60_000),
  });
}

export type NotificationsData = {
  items: NotificationDto[];
  unread: number;
  p0: number;
};

/** A mutation whose `commandKey` is reused while the same payload is retried (INV-24). */
function useCommand<V, R>(
  run: (vars: V, commandKey: string) => Promise<R>,
  invalidate: readonly (readonly unknown[])[],
) {
  const queryClient = useQueryClient();
  const keys = useRef(createCommandKeys());
  return useMutation({
    mutationFn: (vars: V) => run(vars, keys.current.keyFor(JSON.stringify(vars))),
    onSuccess: async () => {
      keys.current.complete();
      await Promise.all(invalidate.map((queryKey) => queryClient.invalidateQueries({ queryKey })));
    },
  });
}

export function useCreateHouse() {
  const api = useApi();
  return useCommand(
    (name: string, commandKey) => api.createHouse({ commandKey, name }),
    [housesKey, homeKey],
  );
}

export function useSetGrant(houseId: string) {
  const api = useApi();
  return useCommand(
    (v: { principalId: string; level: SetGrantBody['level']; isAdmin: boolean }, commandKey) =>
      api.setGrant(houseId, v.principalId, { commandKey, level: v.level, isAdmin: v.isAdmin }),
    [houseKey(houseId), housesKey, homeKey],
  );
}

export function useCreateRoom(houseId: string) {
  const api = useApi();
  return useCommand(
    (v: { name: string; kind: 'room' | 'private' }, commandKey) =>
      api.createRoom({
        commandKey,
        houseId,
        kind: v.kind,
        name: v.name,
        memberIds: [],
        agentIds: [],
      }),
    [houseKey(houseId), homeKey],
  );
}

export function useCreateInvitation() {
  const api = useApi();
  return useCommand(
    (v: Omit<CreateInvitationBody, 'commandKey'>, commandKey) =>
      api.createInvitation({ ...v, commandKey }),
    [invitationsKey],
  );
}

export function useRevokeInvitation() {
  const api = useApi();
  return useCommand(
    (id: string, commandKey) => api.revokeInvitation(id, commandKey),
    [invitationsKey],
  );
}

export function useSetMember(roomId: string) {
  const api = useApi();
  return useCommand(
    (
      v: { principalId: string; access: SetMemberBody['access']; roles: SetMemberBody['roles'] },
      commandKey,
    ) => api.setMember(roomId, v.principalId, { commandKey, access: v.access, roles: v.roles }),
    [roomDetailKey(roomId)],
  );
}

export function useRemoveMember(roomId: string) {
  const api = useApi();
  return useCommand(
    (principalId: string, commandKey) => api.removeMember(roomId, principalId, commandKey),
    [roomDetailKey(roomId)],
  );
}

export function useOpenNotification() {
  const api = useApi();
  return useCommand(
    (id: string, commandKey) => api.openNotification(id, commandKey),
    [notificationsKey, homeKey],
  );
}

/** Heartbeat while the room is visible and the list of who is present, with the feed poll (10 §5). */
export function useRoomPresence(roomId: string) {
  const api = useApi();
  useEffect(() => {
    const heartbeat = createHeartbeat({
      beat: async () => {
        await api.heartbeat(roomId);
      },
      isVisible: () => document.visibilityState === 'visible',
      isNotFound,
    });
    heartbeat.start();
    return () => {
      heartbeat.stop();
    };
  }, [api, roomId]);
  return useQuery({
    queryKey: ['presence', roomId],
    queryFn: async () => (await api.presence(roomId)).present,
    retry: false,
    refetchInterval: () => (document.visibilityState === 'visible' ? 2_000 : 15_000),
  });
}

/** The room's whole feed for the audit panel: pages from seq 0, then polls for newer events. */
export function useAuditEvents(roomId: string) {
  const api = useApi();
  const [events, setEvents] = useState<EventDto[]>([]);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let cancelled = false;
    let cursor = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    setEvents([]);
    const tick = async () => {
      try {
        for (;;) {
          const page = await api.events(roomId, cursor);
          if (cancelled) return;
          if (page.items.length > 0) {
            cursor = page.items[page.items.length - 1]?.seq ?? cursor;
            setEvents((old) => [
              ...old,
              ...page.items.filter((e) => e.seq > (old.at(-1)?.seq ?? 0)),
            ]);
          }
          if (!page.hasMore) break;
        }
        setFailed(false);
      } catch (error) {
        if (isNotFound(error) || cancelled) {
          setFailed(true);
          return;
        }
      }
      timer = setTimeout(() => void tick(), 2_000);
    };
    void tick();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [api, roomId]);
  return { events, failed };
}
