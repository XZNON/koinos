import {
  AcceptInvitationBody,
  AccountLinkDto,
  AccountLinkReplayDto,
  type ErrorCode,
  ErrorEnvelope,
  EventPageDto,
  InvitationPreviewDto,
  JiraIssueDto,
  MessageListDto,
  PostMessageBody,
  PostMessageResponse,
  RoomDto,
  SessionDto,
  SignInBody,
  SwitchWorkspaceBody,
} from '@koinos/contracts';
import { parseRetryAfter, throttle } from '../lib/throttle.js';

/** The zod schemas of the contracts all satisfy this. */
interface Parser<T> {
  parse(data: unknown): T;
}

/** A failed API call, with the typed code of the error envelope (06 §Conventions). */
export class ApiError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly status: number,
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export function isNotFound(error: unknown): boolean {
  return error instanceof ApiError && error.code === 'not_found';
}

export type PostMessageInput = Omit<PostMessageBody, 'addressedIds'> & { addressedIds?: string[] };

/** The one API surface the screens use. Forge swaps in an `invokeRemote` implementation (02). */
export interface ApiClient {
  session(): Promise<SessionDto>;
  signIn(body: SignInBody): Promise<SessionDto>;
  signOut(): Promise<void>;
  previewInvitation(token: string): Promise<InvitationPreviewDto>;
  acceptInvitation(body: AcceptInvitationBody): Promise<SessionDto>;
  /** Switches the signed-in standalone session to another of its workspaces (06 `POST /auth/workspace`). */
  switchWorkspace(workspaceId: string): Promise<SessionDto>;
  /** Forge only: a one-time code for linking a standalone account (09 §2.3). */
  createAccountLink(commandKey: string): Promise<AccountLinkDto | AccountLinkReplayDto>;
  jiraIssue(key: string): Promise<JiraIssueDto>;
  getRoom(roomId: string): Promise<RoomDto>;
  events(roomId: string, after: number, limit?: number): Promise<EventPageDto>;
  messages(roomId: string, options?: { before?: number; limit?: number }): Promise<MessageListDto>;
  postMessage(roomId: string, body: PostMessageInput): Promise<PostMessageResponse>;
  /** Any other route: one typed call with the same error handling (S2c screens use it). */
  call<T>(call: ApiCall<T>): Promise<T>;
}

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

/** A request and the schema of its response; `schema: null` for an empty (204) response. */
export interface ApiCall<T> {
  method: HttpMethod;
  path: string;
  schema: { parse(data: unknown): T } | null;
  body?: unknown;
}

/** What a transport hands back: enough to tell success from the error envelope. */
export interface TransportResponse {
  status: number;
  /** Present on `fetch` responses; read for `Retry-After` on a 429. */
  headers?: { get(name: string): string | null };
  json(): Promise<unknown>;
}

/** Carries one request. `fetch` and Forge `invokeRemote` each provide one (02). */
export type Transport = (
  method: HttpMethod,
  path: string,
  body?: unknown,
) => Promise<TransportResponse>;

export interface FetchClientOptions {
  baseUrl?: string;
  fetch?: typeof fetch;
}

export function createFetchClient(options: FetchClientOptions = {}): ApiClient {
  const baseUrl = options.baseUrl ?? '/api/v1';
  const doFetch = options.fetch ?? ((input, init) => globalThis.fetch(input, init));
  return createClient((method, path, body) => {
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (method !== 'GET') headers['X-Koinos-Csrf'] = '1';
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    return doFetch(`${baseUrl}${path}`, {
      method,
      credentials: 'include',
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  });
}

/** The route table over any transport; paths are relative to `/api/v1` (06). */
export function createClient(transport: Transport): ApiClient {
  async function request<T>(
    method: HttpMethod,
    path: string,
    schema: Parser<T> | null,
    body?: unknown,
  ): Promise<T> {
    const response = await transport(method, path, body);
    if (response.status === 429) {
      throttle.limited(parseRetryAfter(response.headers?.get('retry-after')));
    } else if (response.status >= 200 && response.status < 300) {
      throttle.ok();
    }
    if (!(response.status >= 200 && response.status < 300)) throw await toApiError(response);
    if (schema === null) return undefined as T;
    return schema.parse(await response.json());
  }

  const get = <T>(path: string, schema: Parser<T>) => request('GET', path, schema);
  const post = <T>(path: string, schema: Parser<T> | null, body?: unknown) =>
    request('POST', path, schema, body);

  return {
    call: (c) => request(c.method, c.path, c.schema, c.body),
    session: () => get('/auth/session', SessionDto),
    signIn: (body) => post('/auth/sign-in', SessionDto, SignInBody.parse(body)),
    signOut: () => post('/auth/sign-out', null),
    previewInvitation: (token) => post('/invitations/preview', InvitationPreviewDto, { token }),
    acceptInvitation: (body) =>
      post('/invitations/accept', SessionDto, AcceptInvitationBody.parse(body)),
    switchWorkspace: (workspaceId) =>
      post('/auth/workspace', SessionDto, SwitchWorkspaceBody.parse({ workspaceId })),
    createAccountLink: (commandKey) =>
      post('/account-links', AccountLinkDto.or(AccountLinkReplayDto), { commandKey }),
    jiraIssue: (key) => get(`/jira/issues/${encodeURIComponent(key)}`, JiraIssueDto),
    getRoom: (roomId) => get(`/rooms/${encodeURIComponent(roomId)}`, RoomDto),
    events: (roomId, after, limit) => {
      const query = new URLSearchParams({ after: String(after) });
      if (limit !== undefined) query.set('limit', String(limit));
      return get(`/rooms/${encodeURIComponent(roomId)}/events?${query.toString()}`, EventPageDto);
    },
    messages: (roomId, opts = {}) => {
      const query = new URLSearchParams();
      if (opts.before !== undefined) query.set('before', String(opts.before));
      if (opts.limit !== undefined) query.set('limit', String(opts.limit));
      const qs = query.size > 0 ? `?${query.toString()}` : '';
      return get(`/rooms/${encodeURIComponent(roomId)}/messages${qs}`, MessageListDto);
    },
    postMessage: (roomId, body) =>
      post(
        `/rooms/${encodeURIComponent(roomId)}/messages`,
        PostMessageResponse,
        PostMessageBody.parse(body),
      ),
  };
}

async function toApiError(response: TransportResponse): Promise<ApiError> {
  let parsed: ReturnType<typeof ErrorEnvelope.safeParse> | null = null;
  try {
    parsed = ErrorEnvelope.safeParse(await response.json());
  } catch {
    // not JSON
  }
  if (parsed?.success) {
    const { code, message, details } = parsed.data.error;
    return new ApiError(code, message, response.status, details);
  }
  return new ApiError('internal', 'Something went wrong. Try again.', response.status);
}
