/** Where the CLI writes. Links and IDs go to `stdout` only, never to a logger (12 §4). */
export interface CliIo {
  stdout: (line: string) => void;
  stderr: (line: string) => void;
  env: Record<string, string | undefined>;
}

export type CliCommand = (
  args: { values: Record<string, string | boolean | undefined> },
  io: CliIo,
) => Promise<void>;

export function requireOption(
  values: Record<string, string | boolean | undefined>,
  key: string,
): string {
  const v = values[key];
  if (typeof v !== 'string' || v.trim() === '') throw new Error(`--${key} is required`);
  return v;
}

export function requireEnv(io: CliIo, key: string): string {
  const v = io.env[key];
  if (!v) throw new Error(`${key} is not set`);
  return v;
}
