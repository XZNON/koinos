import type { Connector, ConnectorId } from '@koinos/contracts';

/**
 * The connector port (09 §1). `core` knows only this interface; `web` builds the registry from
 * `packages/connectors` at boot, and an empty one is valid (C-4, D21).
 */
export type { Connector, ConnectorId };

export interface ConnectorRegistry {
  get(id: ConnectorId): Connector | undefined;
}

export const EMPTY_CONNECTOR_REGISTRY: ConnectorRegistry = { get: () => undefined };

export function connectorRegistry(connectors: readonly Connector[]): ConnectorRegistry {
  const byId = new Map(connectors.map((c) => [c.id, c]));
  return { get: (id) => byId.get(id) };
}
