import {
  ErrorEnvelope,
  EventPageDto,
  MessageListDto,
  PostMessageResponse,
  SessionDto,
} from '@koinos/contracts';
import { hashPassword } from '@koinos/core';
import { createTestDb, type TestDb } from '@koinos/db/testing';
import type { FastifyInstance } from 'fastify';
import { createSession } from '../src/auth/sessions.js';
import { buildServer, type ServerOptions } from '../src/server.js';

export const ORIGIN = 'http://localhost:5173';
export const PASSWORD = 'correct-horse-battery';

export interface TestApp {
  app: FastifyInstance;
  t: TestDb;
  close(): Promise<void>;
}

export async function startApp(
  options: Partial<Omit<ServerOptions, 'handle'>> = {},
  t?: TestDb,
): Promise<TestApp> {
  const db = t ?? (await createTestDb());
  const app = await buildServer({
    handle: db,
    publicOrigin: ORIGIN,
    cookieSecure: false,
    logLevel: 'silent',
    ...options,
  });
  return {
    app,
    t: db,
    async close() {
      await app.close();
      if (!t) await db.destroy();
    },
  };
}

export interface ApiOptions {
  body?: unknown;
  /** Raw `koinos_session` token. */
  session?: string;
  headers?: Record<string, string>;
  /** Leave the CSRF headers off. */
  noCsrf?: boolean;
  origin?: string;
}

export interface ApiResponse {
  status: number;
  body: unknown;
  raw: string;
  headers: Record<string, unknown>;
  cookies: {
    name: string;
    value: string;
    httpOnly?: boolean;
    secure?: boolean;
    sameSite?: string;
    path?: string;
    maxAge?: number;
  }[];
}

export async function api(
  app: FastifyInstance,
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  path: string,
  o: ApiOptions = {},
): Promise<ApiResponse> {
  const headers: Record<string, string> = { ...o.headers };
  if (o.session) headers.cookie = `koinos_session=${o.session}`;
  if (method !== 'GET' && !o.noCsrf) {
    headers['x-koinos-csrf'] = '1';
    headers.origin = o.origin ?? ORIGIN;
  }
  const res = await app.inject({
    method,
    url:
      path.startsWith('/') && !path.startsWith('/healthz') && !path.startsWith('/readyz')
        ? `/api/v1${path}`
        : path,
    headers,
    ...(o.body !== undefined ? { payload: o.body as object } : {}),
  });
  let body: unknown;
  try {
    body = res.body ? JSON.parse(res.body) : undefined;
  } catch {
    body = undefined;
  }
  return {
    status: res.statusCode,
    body,
    raw: res.body,
    headers: res.headers,
    cookies: res.cookies,
  };
}

let hashed: Promise<string> | undefined;
/** Argon2 hash of `PASSWORD`, computed once, for testkit's `memberWithHome({ passwordHash })`. */
export const passwordHash = (): Promise<string> => (hashed ??= hashPassword(PASSWORD));

export interface MemberLike {
  userAccountId: string;
  workspaceId: string;
  principalId: string;
}

/** A live session for a member, created directly as sign-in would. Returns the raw cookie token. */
export function sessionFor(t: TestDb, m: MemberLike): Promise<string> {
  return createSession(t.db, {
    userAccountId: m.userAccountId,
    workspaceId: m.workspaceId,
    principalId: m.principalId,
  });
}

let counter = 0;
/** A uuid v7-shaped command key (the contract checks the shape only). */
export function commandKey(): string {
  counter += 1;
  const tail = counter.toString(16).padStart(12, '0');
  return `01900000-0000-7000-8000-${tail}`;
}

/** Typed readers of response bodies, parsed with the contracts so tests need no `any`. */
export const errorCode = (res: ApiResponse): string => ErrorEnvelope.parse(res.body).error.code;
export const sessionOf = (res: ApiResponse): SessionDto => SessionDto.parse(res.body);
export const posted = (res: ApiResponse): PostMessageResponse =>
  PostMessageResponse.parse(res.body);
export const events = (res: ApiResponse): EventPageDto => EventPageDto.parse(res.body);
export const messages = (res: ApiResponse): MessageListDto => MessageListDto.parse(res.body);
