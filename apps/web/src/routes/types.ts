import type { ConnectorRegistry, FaultStore } from '@koinos/core';
import type { Db } from '@koinos/db';
import type { TokenCache } from '../forge/token-cache.js';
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
  /** Registered connectors; empty is valid (C-4). */
  connectors: ConnectorRegistry;
  /** In-memory Forge tokens (09 §2.4). */
  tokenCache: TokenCache;
  /** The model kill switch (`KOINOS_KILL_SWITCH`), shown by `/ops/summary`. */
  killSwitch?: boolean;
  /** `KOINOS_DEMO_MODE_ALLOWED` (INV-29). */
  demoAllowed: boolean;
  /** Armed demo faults of this process (DN-15). */
  faults: FaultStore;
  /** Routes a person may choose for an agent role (08 section 5, D24). */
  selectableRoutes: readonly string[];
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
