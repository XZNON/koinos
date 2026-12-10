import { HoldDto } from '@koinos/contracts';
import { useApiClient } from './context.js';
import { actionKey, useSendCommand } from './sends.js';

const enc = encodeURIComponent;

export type HoldVerb = 'mark-ready' | 'backup-clear' | 'override-stale';

/** Places an editorial hold on a proposed send; role-gated, so no control generation. */
export function usePlaceHold(actionId: string) {
  const client = useApiClient();
  return useSendCommand(
    (v: { reason: string }, commandKey) =>
      client.call({
        method: 'POST',
        path: `/actions/${enc(actionId)}/holds`,
        schema: HoldDto,
        body: { commandKey, reason: v.reason },
      }),
    [actionKey(actionId), ['artifact']],
  );
}

/** A hold step. Clearing never sends (D14); the card still needs its approval and confirm. */
export function useHoldStep(actionId: string) {
  const client = useApiClient();
  return useSendCommand(
    (v: { holdId: string; verb: HoldVerb; reason?: string }, commandKey) =>
      client.call({
        method: 'POST',
        path: `/holds/${enc(v.holdId)}/${v.verb}`,
        schema: HoldDto,
        body: v.reason === undefined ? { commandKey } : { commandKey, reason: v.reason },
      }),
    [actionKey(actionId), ['artifact']],
  );
}
