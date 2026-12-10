// Compose healthcheck: `node dist/healthcheck.js --heartbeat <path> <maxAgeSeconds>` exits 0 when
// the worker loop touched the file recently, else 1 (12 section 1). Reads nothing else.
import { heartbeatFresh } from './heartbeat-check.js';

const [flag, file, maxAge] = process.argv.slice(2);
const seconds = Number(maxAge);
const ok =
  flag === '--heartbeat' &&
  file !== undefined &&
  Number.isFinite(seconds) &&
  seconds > 0 &&
  heartbeatFresh(file, seconds);
process.exit(ok ? 0 : 1);
