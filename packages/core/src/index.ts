// Append-only: each slice adds the exports of its use cases (11, shared-file rules).
export { KoinosError, isKoinosError } from './errors.js';
export type { Actor } from './authz/actor.js';
export { check, type Resource, type RoomOp, type RoomResource } from './authz/check.js';
export { canonicalJson, fingerprint } from './commands/canonical-json.js';
export {
  runCommand,
  type CommandInput,
  type CommandOutcome,
  type CommandResult,
} from './commands/receipts.js';
export { appendEvent, type AppendEventInput } from './feed/append.js';
export { readEvents, type ReadEventsInput } from './feed/read.js';
export { writeNotification, type NotificationInput } from './notifications/write.js';
export { hashPassword, verifyPassword } from './auth/password.js';
export {
  SYSTEM_PRINCIPAL_NAME,
  createStandaloneWorkspace,
  getSystemPrincipalId,
} from './places/workspaces.js';
export { createHome } from './places/homes.js';
export { hashLinkToken, newLinkToken } from './places/link-tokens.js';
export {
  MEMBER_INVITATION_TTL_DAYS,
  acceptMemberInvitation,
  createMemberInvitation,
  previewInvitation,
  type AcceptedInvitation,
  type CreateMemberInvitationInput,
  type CreatedInvitation,
} from './places/invitations.js';
export { loadActor, principalRefs } from './places/principals.js';
export { authorizeRoom, getRoom, loadRoomResource } from './places/rooms.js';
export {
  POST_MESSAGE_ROUTE_ID,
  listMessages,
  postMessage,
  postMessageCommand,
} from './chat/messages.js';
export {
  REINSTALL_WINDOW_MS,
  getInstallation,
  installInstallation,
  resolveInstallation,
  revokeInstallation,
  type Installation,
  type InstallationClaims,
} from './forge/installations.js';
export { resolveForgePrincipal, type FetchDisplayName } from './forge/principals.js';
