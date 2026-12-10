import { TaskDto, TaskListDto } from '@koinos/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef } from 'react';
import { createCommandKeys } from '../lib/command-key.js';
import type { ApiClient } from './client.js';
import { useApiClient } from './context.js';
import { homeKey } from './places.js';

const enc = encodeURIComponent;
const TASKS_POLL_MS = 3_000;

export const taskBoardKey = (roomId: string) => ['tasks', 'board', roomId] as const;
export const taskKey = (taskId: string) => ['tasks', 'task', taskId] as const;

/** Typed calls for the task routes (06 §Tasks). Every command carries a `commandKey` (INV-24). */
export const tasksApi = (client: ApiClient) => ({
  board: (roomId: string) =>
    client.call({ method: 'GET', path: `/rooms/${enc(roomId)}/tasks`, schema: TaskListDto }),
  task: (taskId: string) =>
    client.call({ method: 'GET', path: `/tasks/${enc(taskId)}`, schema: TaskDto }),
  post: (path: string, body: Record<string, unknown>) =>
    client.call({ method: 'POST', path, schema: TaskDto, body }),
  remove: (path: string, body: Record<string, unknown>) =>
    client.call({ method: 'DELETE', path, schema: TaskDto, body }),
});

export function useTaskBoard(roomId: string) {
  const client = useApiClient();
  return useQuery({
    queryKey: taskBoardKey(roomId),
    queryFn: () => tasksApi(client).board(roomId),
    retry: false,
    refetchInterval: TASKS_POLL_MS,
  });
}

export function useTask(taskId: string) {
  const client = useApiClient();
  return useQuery({
    queryKey: taskKey(taskId),
    queryFn: () => tasksApi(client).task(taskId),
    retry: false,
    refetchInterval: TASKS_POLL_MS,
  });
}

/**
 * One command on the task routes. The `commandKey` is reused while the same payload is retried and
 * renewed after a success; the board, the task and Home's "My tasks" reload afterwards.
 */
export function useTaskCommand(
  run: (
    api: ReturnType<typeof tasksApi>,
    commandKey: string,
    input: Record<string, unknown>,
  ) => Promise<TaskDto>,
) {
  const client = useApiClient();
  const queryClient = useQueryClient();
  const keys = useRef(createCommandKeys());
  return useMutation({
    mutationFn: (input: Record<string, unknown>) =>
      run(tasksApi(client), keys.current.keyFor(JSON.stringify(input)), input),
    onSuccess: async () => {
      keys.current.complete();
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['tasks'] }),
        queryClient.invalidateQueries({ queryKey: homeKey }),
      ]);
    },
  });
}
