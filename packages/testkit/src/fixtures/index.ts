// Append-only registry of fixtures (11, shared-file rules): each slice adds its own line.
export {
  memberWithHome,
  type MemberWithHome,
  type MemberWithHomeOptions,
} from './member-with-home.js';
export {
  roomWithMaster,
  type RoomWithMaster,
  type RoomWithMasterOptions,
} from './room-with-master.js';
export { sendRoom, type SendRoom, type SendRoomOptions } from './send-room.js';
export { forgeInstallationPair, type ForgeInstallationFixture } from './forge-installation-pair.js';
export { houseWith, twoWorkspaces, type HouseFixture, type TwoWorkspaces } from './places.js';
export { taskRoom, type TaskRoom } from './task-room.js';
export { decisionRooms, type DecisionRooms } from './decision-rooms.js';
export { askRooms, type AskRooms } from './ask-rooms.js';
export { personWithPat, type PersonWithPat } from './pat.js';
