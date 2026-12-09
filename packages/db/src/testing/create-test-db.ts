import { randomBytes } from 'node:crypto';
import pg from 'pg';
import { createDb, type DbHandle } from '../client.js';
import { migrateUp } from '../migrate.js';

/** Environment variable carrying the template database name from global setup to the workers. */
export const TEMPLATE_ENV = 'KOINOS_TEST_TEMPLATE_DB';

export function adminUrl(): string {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) throw new Error('TEST_DATABASE_URL is not set (admin URL of the test PostgreSQL)');
  return url;
}

/** `url` with its database replaced by `name`. */
export function urlForDatabase(url: string, name: string): string {
  const u = new URL(url);
  u.pathname = `/${name}`;
  return u.toString();
}

const ident = (name: string): string => `"${name.replace(/"/g, '""')}"`;

async function withAdmin<T>(fn: (client: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString: adminUrl() });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}

/**
 * Drops a database. A pool that was just ended may still hold sockets the server has not yet
 * seen close, so wait for them (SQLSTATE 55006) before forcing, which would surface an error on them.
 */
export function dropDatabase(name: string): Promise<void> {
  return withAdmin(async (c) => {
    for (let attempt = 0; attempt < 20; attempt++) {
      try {
        await c.query(`DROP DATABASE IF EXISTS ${ident(name)}`);
        return;
      } catch (err) {
        if ((err as { code?: string }).code !== '55006') throw err;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
    }
    await c.query(`DROP DATABASE IF EXISTS ${ident(name)} WITH (FORCE)`);
  });
}

/** Creates the migrated template database once per test run (called by the Vitest global setup). */
export async function createTemplateDatabase(): Promise<string> {
  const name = `koinos_test_template_${randomBytes(4).toString('hex')}`;
  await withAdmin(async (c) => {
    await c.query(`CREATE DATABASE ${ident(name)}`);
  });
  // migrateUp opens and closes its own client, so no connection to the template remains.
  await migrateUp(urlForDatabase(adminUrl(), name));
  return name;
}

export interface TestDb extends DbHandle {
  name: string;
  url: string;
}

let counter = 0;

/**
 * A disposable database for one test file. By default it is cloned from the migrated template
 * created by global setup; `{ migrated: false }` gives an empty database.
 */
export async function createTestDb(options: { migrated?: boolean } = {}): Promise<TestDb> {
  const migrated = options.migrated ?? true;
  const template = process.env[TEMPLATE_ENV];
  if (migrated && !template) {
    throw new Error('Integration test global setup did not run (no template database)');
  }
  counter += 1;
  const pool = process.env.VITEST_POOL_ID ?? '0';
  const name = `koinos_test_w${pool}_${process.pid}_${counter}_${randomBytes(3).toString('hex')}`;
  await withAdmin(async (c) => {
    const sql = migrated
      ? `CREATE DATABASE ${ident(name)} TEMPLATE ${ident(template as string)}`
      : `CREATE DATABASE ${ident(name)}`;
    // Cloning needs no other session on the template (55006); wait for a closing one like dropDatabase.
    for (let attempt = 0; ; attempt++) {
      try {
        await c.query(sql);
        return;
      } catch (err) {
        if ((err as { code?: string }).code !== '55006' || attempt >= 50) throw err;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
    }
  });
  const url = urlForDatabase(adminUrl(), name);
  const handle = createDb(url);
  return {
    ...handle,
    name,
    url,
    async destroy() {
      await handle.destroy();
      await dropDatabase(name);
    },
  };
}
