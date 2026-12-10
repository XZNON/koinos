import { fileURLToPath } from 'node:url';

/** Path of the fake OpenCode script; spawn it with `node` (08 §3 stand-in for `opencode run`). */
export const FAKE_OPENCODE_PATH = fileURLToPath(
  new URL('./fake-opencode/main.mjs', import.meta.url),
);
