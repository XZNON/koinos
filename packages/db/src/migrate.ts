import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { runner } from "node-pg-migrate";
import pg from "pg";

/** Directory of the bundled `.sql` migrations. `src/` and `dist/` sit at the same depth. */
export const MIGRATIONS_DIR = fileURLToPath(
  new URL("../migrations", import.meta.url),
);

export const MIGRATIONS_TABLE = "pgmigrations";

/** Applies pending migrations under node-pg-migrate's advisory lock; returns the names applied now. */
export async function migrateUp(databaseUrl: string): Promise<string[]> {
  const applied = await runner({
    databaseUrl,
    dir: MIGRATIONS_DIR,
    direction: "up",
    migrationsTable: MIGRATIONS_TABLE,
    checkOrder: true,
    advisoryLockMode: "wait",
    log: () => {},
  });
  return applied.map((m) => m.name);
}

/** Number of migration files bundled with this build (compared with `appliedCount()` by `/readyz`). */
export function bundledCount(): number {
  return readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith(".sql")).length;
}

/** Number of migrations recorded as applied; 0 when the migrations table does not exist yet. */
export async function appliedCount(
  pool: Pick<pg.Pool, "query">,
): Promise<number> {
  const exists = await pool.query<{ present: boolean }>(
    `SELECT to_regclass('public.${MIGRATIONS_TABLE}') IS NOT NULL AS present`,
  );
  if (!exists.rows[0]?.present) return 0;
  const res = await pool.query<{ n: string }>(
    `SELECT count(*) AS n FROM ${MIGRATIONS_TABLE}`,
  );
  return Number(res.rows[0]?.n ?? 0);
}
