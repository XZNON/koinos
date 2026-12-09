import { parseArgs } from 'node:util';
import { createWorkspaceCommand } from './create-workspace.js';
import { inviteAdminCommand } from './invite-admin.js';
import { resetLinkCommand } from './reset-link.js';
import { migrateCommand } from './migrate.js';
import type { CliCommand, CliIo } from './util.js';

export type { CliCommand, CliIo } from './util.js';

const USAGE = `Usage: koinos <command>

  migrate
  create-workspace --name <name>
  invite-admin --workspace <id> --email <email>
  reset-link --workspace <id> --email <email>`;

const COMMANDS: Record<string, CliCommand> = {
  migrate: migrateCommand,
  'create-workspace': createWorkspaceCommand,
  'invite-admin': inviteAdminCommand,
  'reset-link': resetLinkCommand,
};

/** Runs one command and returns the process exit code. */
export async function runCli(argv: string[], io: CliIo): Promise<number> {
  const [name, ...rest] = argv;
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
