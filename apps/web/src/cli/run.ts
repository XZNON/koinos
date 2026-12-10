import { parseArgs } from 'node:util';
import { createWorkspaceCommand } from './create-workspace.js';
import { inviteAdminCommand } from './invite-admin.js';
import { resetLinkCommand } from './reset-link.js';
import { opsJobsCommand, opsStatusCommand } from './ops.js';
import { restoreFixupCommand, workspacePurgeCommand, workspacesCommand } from './ops-admin.js';
import { migrateCommand } from './migrate.js';
import { spendSetCommand } from './spend-set.js';
import { seedDemoCommand } from './seed-demo.js';
import type { CliCommand, CliIo } from './util.js';

export type { CliCommand, CliIo } from './util.js';

const USAGE = `Usage: koinos <command>

  migrate
  create-workspace --name <name>
  invite-admin --workspace <id> --email <email>
  reset-link --workspace <id> --email <email>
  seed-demo --workspace <id> --issue <KEY> --admin-email <email>
  spend set --scope <global|ws:<id>> --usd <amount>
  ops status
  ops jobs [--retry <job id>]
  workspaces
  workspace purge --workspace <id> --confirm <name>
  restore-fixup`;

const COMMANDS: Record<string, CliCommand> = {
  migrate: migrateCommand,
  'create-workspace': createWorkspaceCommand,
  'invite-admin': inviteAdminCommand,
  'reset-link': resetLinkCommand,
  'seed-demo': seedDemoCommand,
  'spend set': spendSetCommand,
  'ops status': opsStatusCommand,
  'ops jobs': opsJobsCommand,
  workspaces: workspacesCommand,
  'workspace purge': workspacePurgeCommand,
  'restore-fixup': restoreFixupCommand,
};

/** Runs one command and returns the process exit code. */
export async function runCli(argv: string[], io: CliIo): Promise<number> {
  // Two-word commands (`spend set`) are looked up before one-word ones.
  const twoWord =
    argv.length >= 2 && argv[1] && !argv[1].startsWith('-') ? `${argv[0]} ${argv[1]}` : undefined;
  const name = twoWord && twoWord in COMMANDS ? twoWord : argv[0];
  const rest = argv.slice(name === twoWord ? 2 : 1);
  const command = name ? COMMANDS[name] : undefined;
  if (!command) {
    io.stderr(USAGE);
    return 2;
  }
  try {
    const { values } = parseArgs({
      args: rest,
      options: {
        name: { type: 'string' },
        workspace: { type: 'string' },
        email: { type: 'string' },
        issue: { type: 'string' },
        'admin-email': { type: 'string' },
        scope: { type: 'string' },
        usd: { type: 'string' },
        retry: { type: 'string' },
        confirm: { type: 'string' },
      },
      strict: true,
    });
    await command({ values }, io);
    return 0;
  } catch (err) {
    // Messages are written for the operator and carry no secrets.
    io.stderr(err instanceof Error ? err.message : 'Command failed');
    return 1;
  }
}
