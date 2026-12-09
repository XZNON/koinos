import { Kysely, PostgresDialect } from 'kysely';
import pg from 'pg';
import type { DB } from './schema.js';

export type Db = Kysely<DB>;

export interface DbHandle {
  /** Query builder over the generated schema types. */
  db: Db;
  /** The underlying pool, for raw queries such as the `/readyz` probe. */
  pool: pg.Pool;
  /** Ends the pool. Call once at shutdown. */
  destroy(): Promise<void>;
}

/**
 * Creates the pool and the Kysely instance. Postgres `bigint` (int8) columns such as
 * `room.last_seq` and `event.seq` arrive as strings; convert them at the repository boundary
 * with `int8ToNumber` (see the package README).
 */
export function createDb(connectionString: string, options: { max?: number } = {}): DbHandle {
  const pool = new pg.Pool({ connectionString, max: options.max ?? 10 });
  const db = new Kysely<DB>({ dialect: new PostgresDialect({ pool }) });
  return { db, pool, destroy: () => db.destroy() };
}
