import type { SendRequest } from '@koinos/contracts';
import type { Tx } from '@koinos/db';
import { appendEvent } from '../feed/append.js';
import { registerDispatchEndHook } from '../sends/dispatch-end-hooks.js';

/** The admin who armed a fault, kept so the audit never presents the drop as Jira's behaviour (S13 ruling 8). */
export interface FaultArmer {
  workspaceId: string;
  principalId: string;
}

/**
 * The armed "drop the next Jira reply" faults of this `web` process, keyed by the installation's
 * `cloudId` (DN-15). In memory only: a restart loses them, and consumption is single-process
 * (ruling 7: there is one `web` process). `filter` is the connector's `replyFilter`
 * and consumes a fault synchronously, so two concurrent sends can never both drop.
 */
export class FaultStore {
  private readonly armed = new Map<string, FaultArmer>();
  private readonly dropped = new Map<string, FaultArmer>();

  arm(cloudId: string, by: FaultArmer): void {
    this.armed.set(cloudId, by);
  }

  isArmed(cloudId: string): boolean {
    return this.armed.has(cloudId);
  }

  /** `ReplyFilter`-compatible; the connector calls it only after a `201` whose author matched. */
  readonly filter = (req: SendRequest): 'pass' | 'drop' => {
    const fault = this.armed.get(req.target.cloudId);
    if (!fault) return 'pass';
    this.armed.delete(req.target.cloudId);
    this.dropped.set(req.actionId, fault);
    return 'drop';
  };

  /** Removes and returns who armed the fault that dropped this action's reply, if one did. */
  takeDropped(actionId: string): FaultArmer | undefined {
    const by = this.dropped.get(actionId);
    this.dropped.delete(actionId);
    return by;
  }
}

/** Writes `action.fault_injected` when a send ends after its reply was dropped by a demo fault. */
export function registerFaultEventHook(faults: FaultStore): () => void {
  return registerDispatchEndHook(async (tx: Tx, end) => {
    const by = faults.takeDropped(end.actionId);
    if (!by || by.workspaceId !== end.workspaceId) return;
    await appendEvent(tx, {
      workspaceId: end.workspaceId,
      roomId: end.roomId,
      kind: 'action.fault_injected',
      subjectKind: 'action',
      subjectId: end.actionId,
      actorPrincipalId: by.principalId,
      realPrincipalId: by.principalId,
      payload: { fault: 'drop_next_jira_reply', to: end.to },
    });
  });
}
