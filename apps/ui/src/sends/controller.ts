/**
 * Whether the viewer is the room's controller. The server computes `RoomDto.controller` (explicit
 * controller, else the lead, a Home's owner); the UI compares it to the viewer and never derives it.
 */
export function isController(
  room: { controller: { id: string } | null } | undefined,
  viewerId: string | undefined,
): boolean {
  return !!room?.controller && !!viewerId && room.controller.id === viewerId;
}
