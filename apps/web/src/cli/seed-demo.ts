import { KoinosError, setupDemo, loadActor } from '@koinos/core';
import { createDb } from '@koinos/db';
import { z } from 'zod';
import { requireEnv, requireOption, type CliCommand } from './util.js';

const ISSUE_KEY = /^[A-Z][A-Z0-9]+-\d+$/;

/**
 * `koinos seed-demo --workspace <id> --issue <KEY> --admin-email <e>`: the same setup as Admin ->
 * demo (S13b, ruling 6). The admin is named, never inferred: the address must belong to an active,
 * non-simulated admin of the workspace. Needs `KOINOS_DEMO_MODE_ALLOWED=true`; format-only issue check.
 */
export const seedDemoCommand: CliCommand = async ({ values }, io) => {
  const workspaceId = z
    .string()
    .uuid('--workspace must be a workspace ID')
    .parse(requireOption(values, 'workspace'));
  const issueKey = requireOption(values, 'issue');
  if (!ISSUE_KEY.test(issueKey)) throw new Error('--issue must look like CKO-1');
  const email = requireOption(values, 'admin-email').trim().toLowerCase();
  if (io.env.KOINOS_DEMO_MODE_ALLOWED !== 'true') {
    throw new Error('KOINOS_DEMO_MODE_ALLOWED is not true; demo setup is disabled');
  }
  const handle = createDb(requireEnv(io, 'DATABASE_URL'), { max: 1 });
  const { db } = handle;
  try {
    const admin = await db
      .selectFrom('principal as p')
      .innerJoin('user_account as a', 'a.id', 'p.user_account_id')
      .select(['p.id', 'p.display_name'])
      .where('p.workspace_id', '=', workspaceId)
      .where('p.kind', '=', 'user')
      .where('p.simulated', '=', false)
      .where('p.status', '=', 'active')
      .where('p.is_admin', '=', true)
      .where('a.disabled_at', 'is', null)
      .where((eb) => eb(eb.fn('lower', ['a.email']), '=', email))
      .executeTakeFirst();
    if (!admin) {
      throw new Error('--admin-email is not an active admin of this workspace');
    }
    const actor = await loadActor(db, admin.id);
    try {
      const out = await setupDemo(db, actor, {
        commandKey: `seed-demo-${crypto.randomUUID()}`,
        issueKey,
        envAllowed: true,
      });
      io.stdout(out.body.houseId);
      io.stdout(`seeded as ${admin.display_name} (${admin.id})`);
    } catch (err) {
      if (err instanceof KoinosError && err.code === 'conflict') {
        throw new Error('This workspace already has a House or is already a demo workspace');
      }
      throw err;
    }
  } finally {
    await handle.destroy();
  }
};
