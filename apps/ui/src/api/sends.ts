import {
  ActionDto,
  ArtifactDto,
  ArtifactSummaryDto,
  listOf,
  type SaveDraftBody,
} from '@koinos/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef } from 'react';
import { createCommandKeys } from '../lib/command-key.js';
import { useApiClient } from './context.js';
import { queryPollMs } from '../lib/poll.js';
import { notificationsKey } from './places.js';

const enc = encodeURIComponent;
// The room feed invalidates these on each event (10 section 5); the poll is only a safety net.
const POLL_MS = 10_000;

export const artifactsKey = (roomId: string) => ['artifacts', roomId] as const;
export const artifactKey = (id: string) => ['artifact', id] as const;
export const actionKey = (id: string) => ['action', id] as const;

/** The drafts of a room, polled (10 §2 `drafts` panel). */
export function useArtifacts(roomId: string) {
  const client = useApiClient();
  return useQuery({
    queryKey: artifactsKey(roomId),
    queryFn: async () =>
      (
        await client.call({
          method: 'GET',
          path: `/rooms/${enc(roomId)}/artifacts`,
          schema: listOf(ArtifactSummaryDto),
        })
      ).items,
    retry: false,
    refetchInterval: queryPollMs(POLL_MS),
  });
}

/** One draft with its head revision and actions, polled so a send's state follows the server. */
export function useArtifact(id: string) {
  const client = useApiClient();
  return useQuery({
    queryKey: artifactKey(id),
    queryFn: () =>
      client.call({ method: 'GET', path: `/artifacts/${enc(id)}`, schema: ArtifactDto }),
    retry: false,
    refetchInterval: queryPollMs(POLL_MS),
  });
}

export function useAction(id: string) {
  const client = useApiClient();
  return useQuery({
    queryKey: actionKey(id),
    queryFn: () => client.call({ method: 'GET', path: `/actions/${enc(id)}`, schema: ActionDto }),
    retry: false,
    refetchInterval: queryPollMs(POLL_MS),
  });
}

/** A command whose key is reused while the same payload is retried (INV-24). */
export function useSendCommand<V, R>(
  run: (vars: V, commandKey: string) => Promise<R>,
  invalidate: readonly (readonly unknown[])[],
) {
  const queryClient = useQueryClient();
  const keys = useRef(createCommandKeys());
  return useMutation({
    mutationFn: (vars: V) => run(vars, keys.current.keyFor(JSON.stringify(vars))),
    onSuccess: () => keys.current.complete(),
    onSettled: async () => {
      await Promise.all(invalidate.map((queryKey) => queryClient.invalidateQueries({ queryKey })));
    },
  });
}

export function useCreateDraft(roomId: string) {
  const client = useApiClient();
  return useSendCommand(
    (v: { controlGeneration: number; title: string; body: string }, commandKey) =>
      client.call({
        method: 'POST',
        path: `/rooms/${enc(roomId)}/artifacts`,
        schema: ArtifactDto,
        body: { ...v, commandKey },
      }),
    [artifactsKey(roomId)],
  );
}

export function useSaveDraft(artifactId: string, roomId: string) {
  const client = useApiClient();
  return useSendCommand(
    (v: Omit<SaveDraftBody, 'commandKey'>, commandKey) =>
      client.call({
        method: 'POST',
        path: `/artifacts/${enc(artifactId)}/revisions`,
        schema: ArtifactDto,
        body: { ...v, commandKey },
      }),
    [artifactKey(artifactId), artifactsKey(roomId)],
  );
}

export function useProposeSend(artifactId: string) {
  const client = useApiClient();
  return useSendCommand(
    (v: { controlGeneration: number; issueKey: string }, commandKey) =>
      client.call({
        method: 'POST',
        path: `/artifacts/${enc(artifactId)}/actions`,
        schema: ActionDto,
        body: {
          commandKey,
          controlGeneration: v.controlGeneration,
          connector: 'jira',
          operation: 'comment.create',
          target: { issueKey: v.issueKey },
          audience: { issue: true },
        },
      }),
    [artifactKey(artifactId)],
  );
}

export type ActionVerb = 'approve' | 'confirm' | 'cancel' | 'check-again' | 'send-again';

/** One action step; the body carries exactly what the server binds the step to (INV-12). */
export function useActionStep(action: ActionDto) {
  const client = useApiClient();
  return useSendCommand(
    (verb: ActionVerb, commandKey) => {
      const body: Record<string, unknown> = { commandKey };
      if (verb === 'approve') {
        body.artifactRevisionId = action.artifactRevisionId;
        body.target = action.target;
        body.audience = action.audience;
      }
      if (verb === 'confirm') body.approvalId = action.approval?.id;
      if (verb === 'send-again') body.acknowledgeDuplicate = true;
      return client.call({
        method: 'POST',
        path: `/actions/${enc(action.id)}/${verb}`,
        schema: ActionDto,
        body,
      });
    },
    [
      actionKey(action.id),
      artifactKey(action.artifactId),
      artifactsKey(action.roomId),
      notificationsKey,
    ],
  );
}
