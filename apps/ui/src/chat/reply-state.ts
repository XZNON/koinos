import { ReplyRequestDto } from '@koinos/contracts';
import type { EventDto, ReplyRequestState } from '@koinos/contracts';

/** What a chip offers the viewer. */
export type ChipAction = 'cancel' | 'retry' | 'stop';

export interface Chip {
  label: string;
  /** `answered` links to the answer; the others never do. */
  linksToAnswer: boolean;
  actions: ChipAction[];
}

/**
 * Chip wording of 10 §4.2. `Queued` shows `#n`, `Declined` its reason, and the two pause states
 * (provider outage, daily limit) come from the DTO; a field the server did not send shows nothing.
 */
const LABELS: Record<ReplyRequestState, string> = {
  queued: 'Queued',
  running: 'Answering…',
  answered: 'Answered',
  declined: 'Declined',
  failed: 'Failed',
  cancelled: 'Cancelled',
};

function labelFor(request: ReplyRequestDto): string {
  const base = LABELS[request.state];
  if (request.state === 'queued') {
    if (request.resumeAt) return 'Paused · daily limit · resumes tomorrow';
    return request.queuePosition ? `${base} · #${request.queuePosition}` : base;
  }
  if (request.state === 'failed' && request.modelAccessOff) return 'Paused: model access off';
  if (request.state === 'running' && request.pausedProvider) return 'Agent unavailable, retrying';
  if (request.state === 'declined' && request.declineReason)
    return `${base} · ${request.declineReason}`;
  return base;
}

/** The chip for one reply request; `viewerId` gates the actions to the requester (06). */
export function chipFor(request: ReplyRequestDto, viewerId: string): Chip {
  const mine = request.requestedBy === viewerId;
  const actions: ChipAction[] = [];
  if (mine && request.state === 'queued') actions.push('cancel');
  if (mine && request.state === 'failed') actions.push('retry');
  // The requester may stop their own running reply (06 `POST /runs/:id/stop`); the server decides.
  if (mine && request.state === 'running' && request.runId) actions.push('stop');
  return {
    label: labelFor(request),
    linksToAnswer: request.state === 'answered',
    actions,
  };
}

/** A reply request with the feed `seq` that last set it. */
export interface TrackedRequest {
  seq: number;
  request: ReplyRequestDto;
}
export type RequestMap = ReadonlyMap<string, TrackedRequest>;

/** Sets one request unless a newer `seq` is already held, so redelivery and reordering are harmless. */
export function applyRequest(map: RequestMap, request: ReplyRequestDto, seq: number): RequestMap {
  const held = map.get(request.id);
  if (held && held.seq > seq) return map;
  const next = new Map(map);
  next.set(request.id, { seq, request });
  return next;
}

/** Folds `reply_request.<state>` feed events (ruling 10) into the map; other events are ignored. */
export function applyReplyEvents(map: RequestMap, events: readonly EventDto[]): RequestMap {
  let out = map;
  for (const event of events) {
    if (!event.kind.startsWith('reply_request.')) continue;
    const parsed = ReplyRequestDto.safeParse(event.payload.replyRequest);
    if (parsed.success) out = applyRequest(out, parsed.data, event.seq);
  }
  return out;
}

/**
 * The requests per question message, oldest first, one per addressed agent: a retry replaces the
 * failed request it retried, so only the newest chip (and one Retry) remains.
 */
export function requestsByMessage(map: RequestMap): Map<string, ReplyRequestDto[]> {
  const all = [...map.values()].map((t) => t.request);
  const newest = new Map<string, ReplyRequestDto>();
  for (const request of all) {
    const key = `${request.messageId}:${request.agent.id}`;
    const held = newest.get(key);
    if (!held || newer(request, held)) newest.set(key, request);
  }
  const out = new Map<string, ReplyRequestDto[]>();
  const kept = [...newest.values()].sort(
    (a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id),
  );
  for (const request of kept) {
    const list = out.get(request.messageId) ?? [];
    list.push(request);
    out.set(request.messageId, list);
  }
  return out;
}

const newer = (a: ReplyRequestDto, b: ReplyRequestDto) =>
  a.createdAt.localeCompare(b.createdAt) > 0 ||
  (a.createdAt === b.createdAt && a.id.localeCompare(b.id) > 0);
