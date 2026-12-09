import { createStandaloneWorkspace } from '@koinos/core';
import { createDb } from '@koinos/db';
import { requireEnv, requireOption, type CliCommand } from './util.js';

/** `koinos create-workspace --name <n>`: a standalone workspace (DN-2); prints its ID. */
export const createWorkspaceCommand: CliCommand = async ({ values }, io) => {
  const name = requireOption(values, 'name');
  const handle = createDb(requireEnv(io, 'DATABASE_URL'), { max: 1 });
  const { db } = handle;
  try {
    const { workspaceId } = await createStandaloneWorkspace(db, name);
    io.stdout(workspaceId);
  } finally {
    await handle.destroy();
  }
};
