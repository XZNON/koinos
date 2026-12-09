import { migrateUp } from '@koinos/db';
import { requireEnv, type CliCommand } from './util.js';

/** `koinos migrate`: applies pending migrations under the advisory lock and prints the applied list. */
export const migrateCommand: CliCommand = async (_args, io) => {
  const applied = await migrateUp(requireEnv(io, 'DATABASE_URL'));
  io.stdout(applied.length === 0 ? 'No pending migrations.' : `Applied:\n${applied.join('\n')}`);
};
