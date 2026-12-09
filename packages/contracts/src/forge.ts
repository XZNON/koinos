import { z } from 'zod';
import { CommandKey, IsoTimestamp } from './common.js';

/** `POST /account-links` (FIT only; 09 §2.3). */
export const CreateAccountLinkBody = z.object({ commandKey: CommandKey });
export type CreateAccountLinkBody = z.infer<typeof CreateAccountLinkBody>;

/** The one-time link code (8 characters, Crockford base32) and the standalone page that redeems it. */
export const AccountLinkDto = z.object({
  code: z.string().length(8),
  url: z.string().url(),
  expiresAt: IsoTimestamp,
});
export type AccountLinkDto = z.infer<typeof AccountLinkDto>;

/** A replay of `POST /account-links`: the stored metadata without the secret (06 §Idempotency). */
export const AccountLinkReplayDto = z.object({ expiresAt: IsoTimestamp });
export type AccountLinkReplayDto = z.infer<typeof AccountLinkReplayDto>;

/** A Jira issue key such as `CKO-1`. */
export const JiraIssueKey = z.string().regex(/^[A-Z][A-Z0-9_]{1,49}-[1-9][0-9]{0,9}$/);

/**
 * `GET /jira/issues/:key` (09 §3.1). The issue fields are read under the viewer's own Jira
 * authority and never stored. Without a Forge user token only the key and link are given.
 */
export const JiraIssueDto = z.union([
  z.object({
    key: z.string(),
    summary: z.string(),
    status: z.string(),
    statusCategory: z.enum(['new', 'indeterminate', 'done']),
    url: z.string().url(),
    readAt: IsoTimestamp,
  }),
  z.object({ key: z.string(), url: z.string().url(), available: z.literal(false) }),
]);
export type JiraIssueDto = z.infer<typeof JiraIssueDto>;

/**
 * Claims of a Forge Invocation Token (09 §2.2) that Koinos reads. Context claims are optional
 * because lifecycle and scheduled invocations may omit them; routes that need them check.
 */
export const FitClaims = z.object({
  app: z.object({
    installationId: z.string().min(1),
    apiBaseUrl: z.string().url(),
    environment: z.object({ id: z.string().min(1).optional() }).optional(),
    /** The module that was invoked; the exact claim name is confirmed in the live check (L3). */
    module: z.object({ key: z.string().min(1).optional() }).optional(),
  }),
  context: z
    .object({
      cloudId: z.string().min(1).optional(),
      siteUrl: z.string().min(1).optional(),
    })
    .optional(),
  /** The Atlassian accountId of the invoking person; absent on lifecycle and scheduled calls. */
  principal: z.string().min(1).optional(),
});
export type FitClaims = z.infer<typeof FitClaims>;

/** Forge lifecycle and scheduled routes, outside `/api/v1` (06 §Forge routes). Shared by web and the manifest test. */
export const FORGE_ROUTES = {
  installed: '/forge/v1/lifecycle/installed',
  uninstalled: '/forge/v1/lifecycle/uninstalled',
  tick: '/forge/v1/tick',
} as const;
