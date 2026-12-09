import type { Transaction } from 'kysely';
import type { Db } from './client.js';
import type { DB } from './schema.js';

export type Tx = Transaction<DB>;

/**
 * Runs `fn` in one transaction: it commits when `fn` resolves and rolls back when it throws.
 * A state update, its `event` row and its jobs are written through the same `Tx` (INV-23).
 */
export function withTx<T>(db: Db, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return db.transaction().execute(fn);
}
