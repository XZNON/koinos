/** Ops of S2 (places and people). `room.read` and `room.post` are S0's and keep their names. */
export const PLACES_OPS = [
  'room.ask',
  'room.update',
  'room.members.set',
  'room.members.remove',
  'room.create:room',
  'room.create:private',
  'room.create:workroom',
  'house.read',
  'house.create',
  'house.grants.set',
  'principal.list',
  'workspace.settings.set',
] as const;
