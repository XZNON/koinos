import {
  SpaceProposalDto,
  WorkspaceSettingsDto,
  listOf,
  type AgentSpacesMode,
} from '@koinos/contracts';
import { useQuery } from '@tanstack/react-query';
import { useApiClient } from './context.js';
import { queryPollMs } from '../lib/poll.js';
import { useSendCommand } from './sends.js';

const enc = encodeURIComponent;
const POLL_MS = 10_000;

export const spaceProposalsKey = (roomId: string) => ['space-proposals', roomId] as const;
const settingsKey = ['workspace-settings'] as const;

/** The room's agent space proposals, newest first (10 §2 `spaces` panel). */
export function useSpaceProposals(roomId: string) {
  const client = useApiClient();
  return useQuery({
    queryKey: spaceProposalsKey(roomId),
    queryFn: async () =>
      (
        await client.call({
          method: 'GET',
          path: `/rooms/${enc(roomId)}/space-proposals`,
          schema: listOf(SpaceProposalDto),
        })
      ).items,
    retry: false,
    refetchInterval: queryPollMs(POLL_MS),
  });
}

export function useDecideSpaceProposal(roomId: string) {
  const client = useApiClient();
  return useSendCommand(
    (v: { id: string; verb: 'approve' | 'decline' }, commandKey) =>
      client.call({
        method: 'POST',
        path: `/space-proposals/${enc(v.id)}/${v.verb}`,
        schema: SpaceProposalDto,
        body: { commandKey },
      }),
    // Approving creates rooms and maybe a House, so the lists refresh too.
    [spaceProposalsKey(roomId), ['rooms'], ['houses'], ['room-detail']],
  );
}

export function useWorkspaceSettings() {
  const client = useApiClient();
  return useQuery({
    queryKey: settingsKey,
    queryFn: () =>
      client.call({ method: 'GET', path: '/workspace/settings', schema: WorkspaceSettingsDto }),
    retry: false,
  });
}

export function useSetAgentSpaces() {
  const client = useApiClient();
  return useSendCommand(
    (v: { agentSpaces: AgentSpacesMode }, commandKey) =>
      client.call({
        method: 'PUT',
        path: '/workspace/settings',
        schema: WorkspaceSettingsDto,
        body: { ...v, commandKey },
      }),
    [settingsKey],
  );
}
