import { writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

/** `/tmp/koinos-worker.hb` in the container (12 §1); `os.tmpdir()` keeps it working on Windows. */
export const HEARTBEAT_PATH = path.join(os.tmpdir(), 'koinos-worker.hb');

/** Touches the heartbeat file; compose treats the worker as healthy if it changed within 60 s. */
export async function writeHeartbeat(file: string = HEARTBEAT_PATH): Promise<void> {
  await writeFile(file, String(Date.now()));
}
