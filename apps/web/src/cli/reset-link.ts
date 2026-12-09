import { createPasswordResetByEmail, getSystemPrincipalId } from '@koinos/core';
import { createDb } from '@koinos/db';
import { z } from 'zod';
import { requireEnv, requireOption, type CliCommand } from './util.js';

/**
 * `koinos reset-link --workspace <id> --email <e>`: a password reset link valid for 1 hour, issued
 * by the workspace's `system` principal. The link is printed once to stdout and never stored or
 * logged; only its hash is in the database (DN-1, 12 section 4).
 */
export const resetLinkCommand: CliCommand = async ({ values }, io) => {
  const workspaceId = z
    .string()
    .uuid('--workspace must be a workspace ID')
    .parse(requireOption(values, 'workspace'));
  const email = requireOption(values, 'email');
  const base = requireEnv(io, 'KOINOS_PUBLIC_URL').replace(/\/+$/, '');
  const handle = createDb(requireEnv(io, 'DATABASE_URL'), { max: 1 });
  const { db } = handle;
  try {
    const createdBy = await getSystemPrincipalId(db, workspaceId);
    const inv = await createPasswordResetByEmail(db, { workspaceId, createdBy, email });
    io.stdout(`${base}/reset#${inv.token}`);
  } catch (err) {
    // Not found is the only expected failure; say it without echoing the email.
    if (err instanceof Error && 'code' in err && err.code === 'not_found') {
      throw new Error('No such person in this workspace');
    }
    throw err;
  } finally {
    await handle.destroy();
  }
};
