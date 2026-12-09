import { createMemberInvitation, getSystemPrincipalId } from '@koinos/core';
import { createDb } from '@koinos/db';
import { z } from 'zod';
import { requireEnv, requireOption, type CliCommand } from './util.js';

/**
 * `koinos invite-admin --workspace <id> --email <e>`: an admin member invitation valid for 7 days,
 * issued by the workspace's `system` principal. The link is printed once and never stored or logged;
 * only its hash is in the database (DN-1).
 */
export const inviteAdminCommand: CliCommand = async ({ values }, io) => {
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
    const inv = await createMemberInvitation(db, {
      workspaceId,
      createdBy,
      email,
      grantsAdmin: true,
    });
    io.stdout(`${base}/invite#${inv.token}`);
  } finally {
    await handle.destroy();
  }
};
