import type { Db } from '@koinos/db';
import type { PresenceStore } from '../presence/store.js';
import type { FastifyInstance, FastifyReply } from 'fastify';
import { SESSION_COOKIE, SESSION_TTL_MS, cookieOptions } from '../auth/sessions.js';

export interface RouteDeps {
  db: Db;
  cookieSecure: boolean;
  /** In-memory presence of this process (06); a fresh server starts empty. */
  presence: PresenceStore;
  /** KOINOS_PUBLIC_URL, the base of one-time links shown to admins (DN-1). */
  publicOrigin: string;
}

export type RouteRegistrar = (app: FastifyInstance, deps: RouteDeps) => void;

export function setSessionCookie(reply: FastifyReply, deps: RouteDeps, token: string): void {
  void reply.setCookie(SESSION_COOKIE, token, {
    ...cookieOptions(deps.cookieSecure),
    maxAge: Math.floor(SESSION_TTL_MS / 1000),
  });
}

export function clearSessionCookie(reply: FastifyReply, deps: RouteDeps): void {
  void reply.clearCookie(SESSION_COOKIE, cookieOptions(deps.cookieSecure));
}
