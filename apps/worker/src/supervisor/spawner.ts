import { spawn } from 'node:child_process';
import type { Readable } from 'node:stream';

export interface SpawnInput {
  /** Executable and any fixed leading arguments (tests put a node script here). */
  command: readonly string[];
  args: readonly string[];
  cwd: string;
  /** The whole environment of the child; nothing is inherited (INV-27). */
  env: Record<string, string>;
  uid?: number;
  gid?: number;
}

export interface SpawnedProcess {
  pid: number | undefined;
  stdout: Readable;
  /** Resolves once, when the process has exited. */
  exit: Promise<{ code: number | null; signal: string | null }>;
  /** Signals the whole process group (the child's own children included). */
  signal(signal: 'SIGTERM' | 'SIGKILL'): void;
}

/** The port the supervisor spawns through; tests inject their own. */
export type Spawner = (input: SpawnInput) => SpawnedProcess;

/** Production spawner: a new process group, with the slot's uid and gid when given (08 §3 step 3). */
export const processSpawner: Spawner = (input) => {
  const [bin, ...prefix] = input.command;
  if (!bin) throw new Error('No command to spawn');
  const child = spawn(bin, [...prefix, ...input.args], {
    cwd: input.cwd,
    env: input.env,
    detached: true,
    stdio: ['ignore', 'pipe', 'ignore'],
    ...(input.uid !== undefined ? { uid: input.uid } : {}),
    ...(input.gid !== undefined ? { gid: input.gid } : {}),
  });
  const exit = new Promise<{ code: number | null; signal: string | null }>((resolve) => {
    child.once('error', () => resolve({ code: 1, signal: null }));
    child.once('close', (code, signal) => resolve({ code, signal }));
  });
  return {
    pid: child.pid,
    stdout: child.stdout,
    exit,
    signal(signal) {
      try {
        if (process.platform !== 'win32' && child.pid) process.kill(-child.pid, signal);
        else child.kill(signal);
      } catch {
        // already gone
      }
    },
  };
};
