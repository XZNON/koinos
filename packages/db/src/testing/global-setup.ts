import { TEMPLATE_ENV, createTemplateDatabase, dropDatabase } from './create-test-db.js';

/**
 * Vitest global setup of the `integration` project: migrates one template database, which every
 * test file clones through `createTestDb()`. Needs `TEST_DATABASE_URL`.
 */
export default async function setup(): Promise<() => Promise<void>> {
  const template = await createTemplateDatabase();
  process.env[TEMPLATE_ENV] = template;
  return async () => {
    await dropDatabase(template);
  };
}
