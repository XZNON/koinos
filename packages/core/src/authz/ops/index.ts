// Append-only registry of authorization operations (11, shared-file rules). A slice adds its ops
// in its own file under this directory and lists the file's ops here. The rules live in ../access.ts.
import { NOTIFICATION_OPS } from './notifications.js';
import { PLACES_OPS } from './places.js';

export const AUTHZ_OPS = [
  'room.read',
  'room.post',
  'ops.read',
  ...PLACES_OPS,
  ...NOTIFICATION_OPS,
] as const;
