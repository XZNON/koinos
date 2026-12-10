import { chown, mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export interface RunDirInput {
  root: string;
  runId: string;
  config: object;
  context: string;
  /** Owner of the directory; unset leaves the supervisor's own uid (isolation off). */
  owner?: { uid: number; gid: number };
}

export interface RunDir {
  dir: string;
  configPath: string;
  remove(): Promise<void>;
}

/**
 * Creates `<root>/<run_id>/` with `opencode.json`, `context.md` and `home/`, owned by the slot's
 * uid with mode `0700` (08 §3 step 2). `remove` deletes it after the run ends.
 */
export async function createRunDir(input: RunDirInput): Promise<RunDir> {
  const dir = join(input.root, input.runId);
  const home = join(dir, 'home');
  await mkdir(home, { recursive: true, mode: 0o700 });
  const configPath = join(dir, 'opencode.json');
  await writeFile(configPath, JSON.stringify(input.config, null, 2), { mode: 0o600 });
  await writeFile(join(dir, 'context.md'), input.context, { mode: 0o600 });
  if (input.owner) {
    for (const path of [dir, home, configPath, join(dir, 'context.md')]) {
      await chown(path, input.owner.uid, input.owner.gid);
    }
  }
  return { dir, configPath, remove: () => rm(dir, { recursive: true, force: true }) };
}
