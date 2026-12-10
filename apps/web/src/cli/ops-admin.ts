import { listWorkspaces, purgeWorkspace, restoreFixup } from '@koinos/core';
import { createDb } from '@koinos/db';
import { requireEnv, requireOption, type CliCommand } from './util.js';

const iso = (d: Date | null): string => (d ? d.toISOString() : '-');

/**
 * `koinos workspaces` (12 section 4): one line per workspace with ID, origin, demo flag,
 * installation, site, created and revoked. IDs and URLs only; no token or hash is read.
 */
export const workspacesCommand: CliCommand = async (_args, io) => {
  const handle = createDb(requireEnv(io, 'DATABASE_URL'), { max: 1 });
  try {
    for (const w of await listWorkspaces(handle.db)) {
      io.stdout(
        [
          w.id,
          w.origin,
          `demo=${w.demoMode}`,
          `installation=${w.installationId ?? '-'}`,
          `site=${w.siteUrl ?? '-'}`,
          `created=${iso(w.createdAt)}`,
          `revoked=${iso(w.revokedAt)}`,
        ].join(' '),
      );
    }
  } finally {
    await handle.destroy();
  }
};

/**
 * `koinos workspace purge --workspace <id> --confirm <name>`: deletes a workspace whose
 * installation was revoked at least 30 days ago (DN-13), in one transaction.
 */
export const workspacePurgeCommand: CliCommand = async ({ values }, io) => {
  const id = requireOption(values, 'workspace');
  const confirm = requireOption(values, 'confirm');
  const handle = createDb(requireEnv(io, 'DATABASE_URL'), { max: 1 });
  try {
    await purgeWorkspace(handle.db, id, confirm);
    io.stdout(`workspace ${id} purged`);
  } catch (err) {
    if (err instanceof Error && 'code' in err) throw new Error(err.message);
    throw err;
  } finally {
    await handle.destroy();
  }
};

/**
 * `koinos restore-fixup` (12 section 5): run once after a restore, before `up -d`. Prints the
 * number of actions moved to `unknown`, live runs failed and claimed jobs requeued.
 */
export const restoreFixupCommand: CliCommand = async (_args, io) => {
  const handle = createDb(requireEnv(io, 'DATABASE_URL'), { max: 1 });
  try {
    const r = await restoreFixup(handle.db);
    io.stdout(`restore-fixup actions=${r.actions} runs=${r.runs} jobs=${r.jobs}`);
  } finally {
    await handle.destroy();
  }
};
