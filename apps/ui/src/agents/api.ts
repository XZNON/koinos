import {
  AgentDto,
  AgentTemplatesDto,
  RoomAgentsDto,
  type CreateAgentBody,
  type UpdateAgentBody,
} from '@koinos/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef } from 'react';
import { useApiClient } from '../api/context.js';
import { createCommandKeys } from '../lib/command-key.js';

const enc = encodeURIComponent;
const roomAgentsKey = (roomId: string) => ['room-agents', roomId] as const;
const agentKey = (id: string) => ['agent', id] as const;

export type RoleFields = Omit<CreateAgentBody, 'commandKey'>;

/** Typed calls for the Agents routes (06 Agents, D24). */
export function useAgentsApi() {
  const client = useApiClient();
  return {
    templates: () =>
      client.call({ method: 'GET', path: '/agent-templates', schema: AgentTemplatesDto }),
    roomAgents: (roomId: string) =>
      client.call({ method: 'GET', path: `/rooms/${enc(roomId)}/agents`, schema: RoomAgentsDto }),
    agent: (id: string) =>
      client.call({ method: 'GET', path: `/agents/${enc(id)}`, schema: AgentDto }),
    createInRoom: (roomId: string, body: CreateAgentBody) =>
      client.call({ method: 'POST', path: `/rooms/${enc(roomId)}/agents`, schema: AgentDto, body }),
    createInHouse: (houseId: string, body: CreateAgentBody & { roomIds: string[] }) =>
      client.call({
        method: 'POST',
        path: `/houses/${enc(houseId)}/agents`,
        schema: AgentDto,
        body,
      }),
    update: (id: string, body: UpdateAgentBody) =>
      client.call({ method: 'PATCH', path: `/agents/${enc(id)}`, schema: AgentDto, body }),
    retire: (id: string, commandKey: string) =>
      client.call({
        method: 'POST',
        path: `/agents/${enc(id)}/retire`,
        schema: AgentDto,
        body: { commandKey },
      }),
    setRooms: (id: string, commandKey: string, roomIds: string[]) =>
      client.call({
        method: 'PUT',
        path: `/agents/${enc(id)}/rooms`,
        schema: AgentDto,
        body: { commandKey, roomIds },
      }),
  };
}

export function useAgentTemplates() {
  const api = useAgentsApi();
  return useQuery({ queryKey: ['agent-templates'], queryFn: api.templates });
}

export function useRoomAgents(roomId: string) {
  const api = useAgentsApi();
  return useQuery({ queryKey: roomAgentsKey(roomId), queryFn: () => api.roomAgents(roomId) });
}

export function useAgent(id: string) {
  const api = useAgentsApi();
  return useQuery({ queryKey: agentKey(id), queryFn: () => api.agent(id) });
}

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

/** Every agent change refreshes the lists, the card and the room and House views that show agents. */
const ALL: readonly (readonly unknown[])[] = [
  ['room-agents'],
  ['agent'],
  ['room-detail'],
  ['house'],
];

export function useCreateAgent(target: { roomId: string } | { houseId: string }) {
  const api = useAgentsApi();
  return useCommand((v: RoleFields & { roomIds?: string[] }, commandKey) => {
    const { roomIds, ...rest } = v;
    return 'roomId' in target
      ? api.createInRoom(target.roomId, { commandKey, ...rest })
      : api.createInHouse(target.houseId, { commandKey, ...rest, roomIds: roomIds ?? [] });
  }, ALL);
}

export function useUpdateAgent(id: string) {
  const api = useAgentsApi();
  return useCommand(
    (v: Omit<UpdateAgentBody, 'commandKey'>, commandKey) => api.update(id, { commandKey, ...v }),
    ALL,
  );
}

export function useRetireAgent(id: string) {
  const api = useAgentsApi();
  return useCommand((_: void, commandKey) => api.retire(id, commandKey), ALL);
}

export function useSetAgentRooms(id: string) {
  const api = useAgentsApi();
  return useCommand((roomIds: string[], commandKey) => api.setRooms(id, commandKey, roomIds), ALL);
}
