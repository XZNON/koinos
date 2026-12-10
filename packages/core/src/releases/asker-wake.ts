import type { Tx } from '@koinos/db';

export interface DecidedPublication {
  id: string;
  workspaceId: string;
  sourceRoomId: string;
  audienceRoomId: string;
  taskId: string | null;
}

/**
 * Seam for S10b (router R4, 05 Task): called in the deciding transaction when a publication leaves
 * `pending` for `released` or `rejected`. S10a has no asker, so it does nothing.
 */
export function onPublicationDecided(
  _tx: Tx,
  _publication: DecidedPublication,
  _outcome: 'released' | 'rejected',
): Promise<void> {
  return Promise.resolve();
}
