import type { ToolName } from '@koinos/contracts';

export interface GrantInput {
  /** `agent_definition.tool_grant`. */
  definitionGrant: readonly string[];
  readOnly: boolean;
  /** The run's audience is a Home (INV-06). */
  home: boolean;
  /** The run's agent is the room master of the audience room. */
  roomMaster: boolean;
}

const READ_ONLY: readonly ToolName[] = ['get', 'reply'];
const HOME: readonly ToolName[] = ['get', 'reply', 'save_draft', 'propose_decision'];
/** A chat reply run never checkpoints, reports or asks for input (those are attempt-run tools). */
const ATTEMPT_ONLY: readonly string[] = ['checkpoint', 'report', 'request_input'];

/**
 * Tool grant of a reply-request run (07): `agent_definition.tool_grant` intersected by trigger.
 * Read-only run: `{get, reply}`. Home run: at most `{get, reply, save_draft, propose_decision}`.
 * `direct_task` only for the room master. The result is always a subset of the definition's grant,
 * so a model can never widen it (INV-07).
 */
export function replyRunGrant(input: GrantInput): string[] {
  let allowed = input.definitionGrant.filter((t) => !ATTEMPT_ONLY.includes(t));
  if (!input.roomMaster) allowed = allowed.filter((t) => t !== 'direct_task');
  if (input.home) allowed = allowed.filter((t) => (HOME as readonly string[]).includes(t));
  if (input.readOnly) allowed = allowed.filter((t) => (READ_ONLY as readonly string[]).includes(t));
  return [...new Set(allowed)];
}

/**
 * Tool grant of an attempt run (07): the definition's grant, at most the task's `tool_grant` when
 * set (INV-07: never wider than the delegating run's), and `direct_task` only for the room master.
 */
export function attemptRunGrant(
  definitionGrant: readonly string[],
  taskGrant: readonly string[] | null,
  roomMaster: boolean,
): string[] {
  let allowed = [...definitionGrant];
  // Attempt-only tools are structural (they act on the run's own task), so the task grant never removes them.
  if (taskGrant) {
    allowed = allowed.filter((t) => ATTEMPT_ONLY.includes(t) || taskGrant.includes(t));
  }
  if (!roomMaster) allowed = allowed.filter((t) => t !== 'direct_task');
  return [...new Set(allowed)];
}
