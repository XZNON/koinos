import type { RouteConfig } from '../../config.js';
import { chatJsonAdapter } from './chat-json.js';
import { subqAdapter } from './subq.js';
import type { SystemOneAdapter } from './types.js';

/** The adapter a route names (`systemone_adapter`, default `chat_json`); chosen by configuration (D20). */
export function adapterFor(route: Pick<RouteConfig, 'systemone_adapter'>): SystemOneAdapter {
  return route.systemone_adapter === 'subq' ? subqAdapter : chatJsonAdapter;
}

export { ProviderFailure } from './types.js';
export type { AdapterInput, AdapterOutput, SystemOneAdapter } from './types.js';
