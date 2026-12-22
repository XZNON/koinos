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
  route,
  type Activation,
  type AgentActivation,
  type RouterMessage,
  type RouterRoom,
} from './chat/router.js';
export {
  cancelReplyRequestCommand,
  replyRequestDtos,
  retryReplyRequestCommand,
} from './chat/reply-requests.js';
export { ensurePersonalAgent } from './chat/personal-agent.js';
export { audiencePrincipals, allMayRead, roomReaders } from './authz/audience.js';
export { replyRunGrant, type GrantInput } from './tools/grant.js';
export { compile } from './compiler/compile.js';
export type { CompileResult, CompileSnapshot } from './compiler/types.js';
export {
  DEFAULT_RUN_BUDGET_MICROUSD,
  setRunBudgetMicrousd,
  startNextForPair,
} from './runs/create.js';
export { gatewayRunOutcomes, type GatewayRefusal } from './runs/gateway-outcomes.js';
export { authenticateRunToken, hashRunToken, mintRunToken, type RunAuth } from './runs/token.js';
export {
  claimRun,
  DEFAULT_WALL_CLOCK_SECONDS,
  type ClaimOptions,
  type ClaimResult,
} from './runs/claim.js';
export { cancelQueuedRuns, endRun, endRunInTx, type EndRunInput } from './runs/end.js';
export { markRunReady } from './runs/ready.js';
export { stopRunCommand, viewerCanStopRun } from './runs/stop.js';
export { getProvenance } from './runs/provenance.js';
export * from './agents/index.js';
export {
  createAgentFromTemplate,
  createRoomMaster,
  repairRoomMasters,
  templateByKey,
  loadAgentTemplates,
  setAgentTemplates,
  syncAgentDefinitions,
  DEFAULT_AGENTS_DIR,
} from './runs/definitions.js';
export type {
  ModelClient,
  ModelRequest,
  Supervisor,
  SupervisorExit,
  SupervisorStartInput,
} from './runs/ports.js';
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
export {
  ACCOUNT_LINK_TTL_MS,
  acceptAccountLink,
  createAccountLink,
  type CreateAccountLinkInput,
} from './forge/account-links.js';
export { normalizeAccountLinkCode } from './forge/crockford.js';
export { readJiraIssue, type ReadJiraIssueInput } from './forge/jira-issues.js';
export {
  EMPTY_CONNECTOR_REGISTRY,
  connectorRegistry,
  type Connector,
  type ConnectorId,
  type ConnectorRegistry,
} from './connectors/registry.js';
export {
  decideOp,
  decideRoomAccess,
  type Facts,
  type GrantFact,
  type OpName,
  type RoomAccessDecision,
  type RoomFacts,
  type Verdict,
} from './authz/access.js';
export {
  type HouseOp,
  type HouseResource,
  type WorkspaceOp,
  type WorkspaceResource,
} from './authz/check.js';
export { authorizeHouse, loadHouseResource, loadRoomFacts } from './authz/load.js';
export { listRoomReaders, roomAccessOf, type RoomAccessOf } from './authz/readers.js';
export { AUTHZ_OPS } from './authz/ops/index.js';
export {
  registerAccessLossHook,
  runAccessLossHooks,
  type AccessLossEvent,
  type AccessLossHook,
} from './places/access-loss-hooks.js';
export {
  INVITATION_KINDS,
  acceptInvitation,
  type AcceptHandler,
} from './places/invitation-kinds/index.js';
export {
  createHouseCommand,
  getHouse,
  listHouses,
  revokeGrantCommand,
  setGrantCommand,
} from './places/houses.js';
export { buildRoomDto, createRoomCommand, listRooms, updateRoomCommand } from './places/rooms.js';
export { removeMemberCommand, setMemberCommand } from './places/members.js';
export { listPrincipals } from './places/principals.js';
export { CONTEXT_PAGE_CHARS, bridgeGet, bridgeReply, runModelRoute } from './runs/bridge.js';
export type { Db } from '@koinos/db';
export {
  CREATE_INVITATION_ROUTE_ID,
  PASSWORD_RESET_TTL_MS,
  REVOKE_INVITATION_ROUTE_ID,
  createInvitationCommand,
  createPasswordResetByEmail,
  listInvitations,
  revokeInvitationCommand,
} from './places/invitation-admin.js';
export { acceptPasswordReset } from './places/invitation-kinds/password-reset.js';
export { listNotifications } from './notifications/read.js';
export { openNotificationCommand } from './notifications/open.js';
export { getHome } from './places/home.js';
export * from './sends/index.js';
export {
  NOTIFICATION_OPS,
  SUBJECT_CHECKS,
  checkNotificationOpen,
  type NotificationSubject,
  type SubjectCheck,
} from './authz/ops/notifications.js';
export * from './tasks/index.js';
export { routeTaskLifecycle, type TaskLifecycleEvent } from './chat/router.js';
export { attemptRunGrant } from './tools/grant.js';
export { createAttemptRun } from './runs/create.js';
export { opsSummary, jobLaneStats, runStats, type JobLaneStat } from './ops/summary.js';
export {
  listDeadJobs,
  retryDeadJob,
  spendRowsForDay,
  unknownActionCount,
  type DeadJob,
  type SpendRow,
} from './ops/jobs.js';
export { pausedMillis } from './runs/paused-time.js';
export { resumeReplyRequest } from './chat/resume.js';
export { nextUtcResume } from './runs/end.js';
export type { GatewayRunOutcomes } from './runs/gateway-outcomes.js';
export * from './handoffs/index.js';
export * from './decisions/index.js';
export * from './spaces/index.js';
export * from './releases/index.js';
export { runWatcher, lockWatcherScope, type WatcherInput } from './watcher/index.js';
export { hasRoomRole, roomRoleHolders, systemPrincipalId } from './authz/roles.js';
export {
  evaluateJudgment,
  dismissJudgmentCommand,
  DISMISS_JUDGMENT_ROUTE_ID,
  isFailure,
  type EvaluateOutcome,
  type SystemOneClient,
  type SystemOneFailure,
  type SystemOneResult,
} from './judgments/index.js';
export * from './demo/index.js';
export { mintPat, hashPat, authenticatePat, PAT_PREFIX, type PatAuth } from './pat/token.js';
export { createPat, listPats, revokePat } from './pat/commands.js';
export { patGet, patReply } from './pat/bridge.js';
export { patSaveDraft, patProposeSend, patProposeDecision } from './pat/bridge-writes.js';
export { restoreFixup, type RestoreFixupResult } from './ops/restore-fixup.js';
export {
  purgeWorkspace,
  listWorkspaces,
  PURGE_ORDER,
  KEPT_TABLES,
  type WorkspaceRow,
} from './ops/purge.js';
