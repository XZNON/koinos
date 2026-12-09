import { sql } from 'kysely';
import type { Db } from '@koinos/db';

/**
 * Scans `to_jsonb(row)::text` of every row of every table in `public` for `needle` and returns
 * the names of the tables that contain it (DN-11 hygiene checks: tokens and issue text are never stored).
 */
export async function tablesContaining(db: Db, needle: string): Promise<string[]> {
  const tables = await sql<{ table_name: string }>`
    select table_name from information_schema.tables
    where table_schema = 'public' and table_type = 'BASE TABLE'`.execute(db);
  const hits: string[] = [];
  for (const { table_name } of tables.rows) {
    const res = await sql<{ n: string }>`
      select count(*)::text as n from ${sql.table(table_name)} t
      where strpos(to_jsonb(t)::text, ${needle}) > 0`.execute(db);
    if (Number(res.rows[0]?.n ?? 0) > 0) hits.push(table_name);
  }
  return hits;
}

/** Throws, naming only the tables, when any row contains `needle`. */
export async function assertNoRowContains(db: Db, needle: string): Promise<void> {
  const hits = await tablesContaining(db, needle);
  if (hits.length > 0) throw new Error(`A stored row contains the secret: ${hits.join(', ')}`);
}
