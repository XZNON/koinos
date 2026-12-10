import { statSync } from 'node:fs';

/** True when the heartbeat file exists and was modified at most `maxAgeSeconds` ago (12 section 1). */
export function heartbeatFresh(file: string, maxAgeSeconds: number, now = Date.now()): boolean {
  try {
    return now - statSync(file).mtimeMs <= maxAgeSeconds * 1000;
  } catch {
    return false;
  }
}
