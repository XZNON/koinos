import { z } from 'zod';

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
