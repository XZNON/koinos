// Append-only registry of authorization operations (11, shared-file rules). Each slice adds its own
// ops to the `RoomOp` union and the `check` function in ../check.ts, and lists them here.
export const AUTHZ_OPS = ['room.read', 'room.post'] as const;
