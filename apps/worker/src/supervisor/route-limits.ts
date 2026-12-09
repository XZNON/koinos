import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import { z } from 'zod';
import type { RouteLimits } from './opencode-config.js';

const File = z.object({
  routes: z.record(
    z.string(),
    z
      .object({
        context_window: z.number().int().positive().optional(),
        max_output_tokens: z.number().int().positive().optional(),
        context_tokens: z.number().int().positive().optional(),
      })
      .passthrough(),
  ),
});

export interface RouteTable {
  limits(route: string): RouteLimits;
  contextTokens(route: string): number | undefined;
}

/**
 * Route limits from `KOINOS_MODELS_CONFIG` (orchestrator ruling 3 on #7): the OpenCode config needs
 * `context_window` and `max_output_tokens`, the compile budget needs `context_tokens`. The worker
 * reads no keys and no URLs from the file.
 */
export function loadRouteTable(path: string): RouteTable {
  const file = File.parse(parse(readFileSync(path, 'utf8')));
  return {
    limits(route) {
      const r = file.routes[route];
      if (!r?.context_window || !r.max_output_tokens) {
        throw new Error(`Route ${route} has no model limits configured`);
      }
      return { contextWindow: r.context_window, maxOutputTokens: r.max_output_tokens };
    },
    contextTokens: (route) => file.routes[route]?.context_tokens,
  };
}
