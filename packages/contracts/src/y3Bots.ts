import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { BotProviderCapabilityReason } from "./botProviderCapabilities.ts";
import { BotAvatarAssetId, BotAvatarProposalId, BotId } from "./botIds.ts";
export { BotAvatarAssetId, BotAvatarProposalId, BotId } from "./botIds.ts";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";

import {
  AuthSessionId,
  CommandId,
  EnvironmentId,
  IsoDateTime,
  MessageId,
  NodeId,
  NonNegativeInt,
  PositiveInt,
  ProjectId,
  RuntimeRequestId,
  RunId,
  ThreadId,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";
import { McpServerName } from "./agentTools.ts";
import { ComposerContextId } from "./composerContext.ts";
import { ProjectIconColor } from "./project.ts";
import { ProviderOptionSelections } from "./model.ts";
import { ProviderDriverKind, ProviderInstanceId } from "./providerInstance.ts";
import { RuntimeMode } from "./providerPolicy.ts";
import { MIN_SCHEDULED_TASK_INTERVAL_MS, ScheduledTaskUpsertSchedule } from "./scheduledTask.ts";

export const BOT_BACKING_PROJECT_PREFIX = "y3-bot-project-";
export const isBotBackingProjectId = (id: ProjectId) => id.startsWith(BOT_BACKING_PROJECT_PREFIX);

const botIdBrand = <Brand extends string>(brand: Parameters<typeof Schema.brand<Brand>>[0]) =>
  TrimmedNonEmptyString.pipe(Schema.brand<Brand>(brand));

export const BotChatId = botIdBrand("BotChatId");
export type BotChatId = typeof BotChatId.Type;
export const BotWorkerId = botIdBrand("BotWorkerId");
export type BotWorkerId = typeof BotWorkerId.Type;
export const BotAutomationId = botIdBrand("BotAutomationId");
export type BotAutomationId = typeof BotAutomationId.Type;
export const BotRunId = botIdBrand("BotRunId");
export type BotRunId = typeof BotRunId.Type;
export const BotMemoryRevisionId = botIdBrand("BotMemoryRevisionId");
export type BotMemoryRevisionId = typeof BotMemoryRevisionId.Type;
export const BotOccurrenceId = botIdBrand("BotOccurrenceId");
export type BotOccurrenceId = typeof BotOccurrenceId.Type;
export const BotClientRequestId = botIdBrand("BotClientRequestId");
export type BotClientRequestId = typeof BotClientRequestId.Type;
export const BotConnectorId = botIdBrand("BotConnectorId");
export type BotConnectorId = typeof BotConnectorId.Type;

export const BotPermissionCeiling = Schema.Union([Schema.Literal("read-only"), RuntimeMode]);
export type BotPermissionCeiling = typeof BotPermissionCeiling.Type;
export const BotStatus = Schema.Literals(["active", "paused", "archived"]);
export type BotStatus = typeof BotStatus.Type;
export const BotChatStatus = Schema.Literals(["active", "archived"]);
export type BotChatStatus = typeof BotChatStatus.Type;
export const BotWorkspaceMode = Schema.Literals(["isolated", "project"]);
export type BotWorkspaceMode = typeof BotWorkspaceMode.Type;
const emojiBase = String.raw`\p{Extended_Pictographic}\uFE0F?\p{Emoji_Modifier}?`;
const singleEmoji = new RegExp(
  String.raw`^(?:${emojiBase}(?:\u200D${emojiBase})*|\p{Regional_Indicator}{1,2}|[#*0-9]\uFE0F?\u20E3|\u{1F3F4}[\u{E0020}-\u{E007E}]+\u{E007F})$`,
  "u",
);
export const BotAvatar = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("lucide"),
    name: TrimmedNonEmptyString.check(
      Schema.isMaxLength(64),
      Schema.isPattern(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
    ),
    color: ProjectIconColor,
  }),
  Schema.Struct({
    kind: Schema.Literal("monogram"),
    text: Schema.String.check(Schema.isPattern(/^[\p{L}\p{N}]{1,2}$/u)),
    color: ProjectIconColor,
  }),
  Schema.Struct({
    kind: Schema.Literal("emoji"),
    emoji: TrimmedNonEmptyString.check(Schema.isMaxLength(64), Schema.isPattern(singleEmoji)),
  }),
  Schema.Struct({ kind: Schema.Literal("image"), assetId: BotAvatarAssetId }),
  Schema.Struct({
    kind: Schema.Literals(["icon", "emoji", "color"]),
    value: TrimmedNonEmptyString.check(Schema.isMaxLength(64)),
    color: Schema.optionalKey(TrimmedNonEmptyString.check(Schema.isMaxLength(64))),
  }),
]);
export type BotAvatar = typeof BotAvatar.Type;
export const BotModelSelection = Schema.Struct({
  providerInstanceId: ProviderInstanceId,
  model: TrimmedNonEmptyString,
  options: Schema.optionalKey(ProviderOptionSelections),
});
export type BotModelSelection = typeof BotModelSelection.Type;

const BotName = TrimmedNonEmptyString.check(Schema.isMaxLength(100));
const BotTitle = TrimmedNonEmptyString.check(Schema.isMaxLength(200));
const BotRole = Schema.String.check(Schema.isMaxLength(200));
const BotPreview = Schema.String.check(Schema.isMaxLength(512));
const BotPrompt = Schema.String.check(
  Schema.isMaxLength(32_768),
  Schema.makeFilter((text) => text.trim().length > 0 || "Expected a non-blank prompt."),
);
const ToolIds = Schema.Array(TrimmedNonEmptyString.check(Schema.isMaxLength(256))).check(
  Schema.isMaxLength(100),
);
export const BotToolAllowlist = Schema.Struct({ skills: ToolIds, mcpServers: ToolIds });
export type BotToolAllowlist = typeof BotToolAllowlist.Type;
const BotIdentityFields = {
  name: BotName,
  avatar: BotAvatar,
  role: BotRole,
  defaultModelSelection: BotModelSelection,
  permissionCeiling: BotPermissionCeiling,
  enabledSkills: ToolIds,
  enabledMcpServers: ToolIds,
};

export const BotAccessScope = Schema.Literals(["workspace", "host"]);
export type BotAccessScope = typeof BotAccessScope.Type;
export const BotEffectiveAccessScope = Schema.Literals([
  "workspace",
  "host",
  "plan_workspace_readonly",
  "unsupported",
  "revoking",
]);
export type BotEffectiveAccessScope = typeof BotEffectiveAccessScope.Type;

export const BotRecord = Schema.Struct({
  id: BotId,
  ...BotIdentityFields,
  status: BotStatus,
  hostEnvironmentId: EnvironmentId,
  /** Legacy presentation hint; it no longer determines Home or execution scope. */
  workspaceMode: BotWorkspaceMode,
  /** Legacy single-project hint. Check authorizedProjectIds for current grants. */
  projectId: Schema.optionalKey(ProjectId),
  backingProjectId: Schema.optionalKey(ProjectId),
  homeChatId: BotChatId,
  authVersion: NonNegativeInt,
  accessScope: BotAccessScope.pipe(Schema.withDecodingDefaultKey(Effect.succeed("workspace"))),
  accessScopeEpoch: NonNegativeInt.pipe(Schema.withDecodingDefaultKey(Effect.succeed(0))),
  accessScopeGrantedAt: Schema.optionalKey(IsoDateTime),
  accessScopeRevokedAt: Schema.optionalKey(IsoDateTime),
  effectiveAccessScope: BotEffectiveAccessScope.pipe(
    Schema.withDecodingDefaultKey(Effect.succeed("workspace")),
  ),
  hostAccessRevoking: Schema.optionalKey(Schema.Boolean),
  hostAccessError: Schema.optionalKey(Schema.String),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
});
export type BotRecord = typeof BotRecord.Type;

export const BotRunState = Schema.Literals([
  "idle",
  "running",
  "waiting",
  "needs_you",
  "auth_pending",
  "paused",
  "offline",
  "error",
]);
export type BotRunState = typeof BotRunState.Type;
const BotAvailabilityFields = {
  capabilityReason: Schema.optionalKey(BotProviderCapabilityReason),
};
export const BotProjectAuthorization = Schema.Struct({
  botId: BotId,
  projectId: ProjectId,
  authorizedAt: IsoDateTime,
  updatedAt: IsoDateTime,
  revokedAt: Schema.optionalKey(IsoDateTime),
});
export type BotProjectAuthorization = typeof BotProjectAuthorization.Type;
const BotProjectAuthorizationFields = {
  authorizedProjectIds: Schema.optionalKey(Schema.Array(ProjectId)),
  projectAuthorizations: Schema.optionalKey(Schema.Array(BotProjectAuthorization)),
};
export const BotSummary = Schema.Struct({
  ...BotAvailabilityFields,
  ...BotProjectAuthorizationFields,
  ...BotRecord.fields,
  latestMessagePreview: Schema.NullOr(BotPreview),
  latestActivityAt: Schema.NullOr(IsoDateTime),
  unreadCount: NonNegativeInt,
  needsYouCount: NonNegativeInt,
  activeRunCount: NonNegativeInt,
  runState: BotRunState,
  modelUnavailableReason: Schema.optionalKey(BotPreview),
});
export type BotSummary = typeof BotSummary.Type;

export const BotChat = Schema.Struct({
  homeModelSyncPending: Schema.optionalKey(Schema.Literal(true)),
  id: BotChatId,
  botId: BotId,
  kind: Schema.Literals(["home", "job", "assigned"]),
  detachedAt: Schema.optionalKey(IsoDateTime),
  authorityEpoch: Schema.optionalKey(NonNegativeInt),
  title: TrimmedNonEmptyString,
  threadId: ThreadId,
  projectId: Schema.optionalKey(ProjectId),
  workspaceLabel: Schema.String,
  latestMessagePreview: Schema.optionalKey(Schema.NullOr(BotPreview)),
  latestActivityAt: Schema.optionalKey(Schema.NullOr(IsoDateTime)),
  frozenModelSelection: BotModelSelection,
  permissionCeiling: BotPermissionCeiling,
  status: BotChatStatus,
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
  archivedAt: Schema.NullOr(IsoDateTime),
});
export type BotChat = typeof BotChat.Type;

export const BotWaitingReason = Schema.Literals([
  "queued",
  "bot_busy",
  "chat_busy",
  "approval",
  "question",
  "owner_action",
  "worker_limit",
  "worker_running",
  "host_offline",
  "model_unavailable",
  "bot_paused",
  "bot_archived",
  "chat_archived",
  "automation_paused",
  "authorization_revoked",
  "budget_exhausted",
  "queue_full",
]);
export type BotWaitingReason = typeof BotWaitingReason.Type;
export const BotWorkerStatus = Schema.Literals([
  "queued",
  "running",
  "needs_you",
  "completed",
  "failed",
  "stopped",
]);
export type BotWorkerStatus = typeof BotWorkerStatus.Type;
export const BotWorker = Schema.Struct({
  latestFollowupRunId: Schema.optionalKey(BotRunId),
  id: BotWorkerId,
  botId: BotId,
  chatId: BotChatId,
  originThreadId: ThreadId,
  taskId: Schema.NullOr(NodeId),
  workerThreadId: Schema.NullOr(ThreadId),
  title: BotTitle,
  providerInstanceId: ProviderInstanceId,
  model: TrimmedNonEmptyString,
  worktreePath: Schema.NullOr(Schema.String),
  branch: Schema.NullOr(Schema.String),
  prUrl: Schema.NullOr(Schema.String),
  permissionCeiling: BotPermissionCeiling,
  status: BotWorkerStatus,
  waitingReason: Schema.NullOr(BotWaitingReason),
  summary: Schema.NullOr(Schema.String),
  reportedBackAt: Schema.NullOr(IsoDateTime),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
});
export type BotWorker = typeof BotWorker.Type;

export const MAX_BOT_MEMORY_FILE_BYTES = 64 * 1024;
export const BotMemoryTopicSlug = Schema.String.check(
  Schema.isPattern(/^[a-z0-9]+(?:-[a-z0-9]+)*$(?![\s\S])/),
  Schema.isMaxLength(64),
);
export type BotMemoryTopicSlug = typeof BotMemoryTopicSlug.Type;
const BotMemoryTopicPath = Schema.TemplateLiteral(["topics/", BotMemoryTopicSlug, ".md"]).check(
  Schema.isPattern(/^topics\/[a-z0-9]+(?:-[a-z0-9]+)*\.md$(?![\s\S])/),
  Schema.isMaxLength(74),
);
export const BotMemoryPath = Schema.Union([
  Schema.Literals(["SOUL.md", "MEMORY.md"]),
  BotMemoryTopicPath,
]);
export type BotMemoryPath = typeof BotMemoryPath.Type;
export const BotMemoryKind = Schema.Literals(["soul", "memory", "topic"]);
export type BotMemoryKind = typeof BotMemoryKind.Type;
const BotMemoryContent = Schema.String.check(Schema.isMaxLength(MAX_BOT_MEMORY_FILE_BYTES));
const BotMemorySummary = Schema.String.check(Schema.isMaxLength(512));
export const BotMemoryFile = Schema.Struct({
  path: BotMemoryPath,
  kind: BotMemoryKind,
  projectId: Schema.optionalKey(ProjectId),
  currentRevision: BotMemoryRevisionId,
  updatedAt: IsoDateTime,
  sizeBytes: NonNegativeInt,
});
export type BotMemoryFile = typeof BotMemoryFile.Type;
export const BotMemoryRevisionSummary = Schema.Struct({
  revisionId: BotMemoryRevisionId,
  version: PositiveInt,
  path: BotMemoryPath,
  author: Schema.Literals(["owner", "bot", "rollback"]),
  projectId: Schema.optionalKey(ProjectId),
  summary: Schema.optionalKey(BotMemorySummary),
  createdAt: IsoDateTime,
  rolledBackFromVersion: Schema.optionalKey(PositiveInt),
});
export type BotMemoryRevisionSummary = typeof BotMemoryRevisionSummary.Type;
export const BotMemoryRevision = Schema.Struct({
  ...BotMemoryRevisionSummary.fields,
  content: BotMemoryContent,
});
export type BotMemoryRevision = typeof BotMemoryRevision.Type;

export const BotRunBounds = Schema.Struct({
  maxTurns: PositiveInt.check(Schema.isLessThanOrEqualTo(100)),
  maxElapsedMs: PositiveInt.check(Schema.isLessThanOrEqualTo(24 * 60 * 60 * 1_000)),
  maxConcurrentWorkers: NonNegativeInt.check(Schema.isLessThanOrEqualTo(16)),
  maxQueueDepth: NonNegativeInt.check(Schema.isLessThanOrEqualTo(32)),
});
export type BotRunBounds = typeof BotRunBounds.Type;
export const BotTimezone = TrimmedNonEmptyString.check(
  Schema.makeFilter((timezone) => {
    if (!/^[a-z][a-z0-9_+-]*(?:\/[a-z0-9_+-]+)*$/i.test(timezone))
      return "Expected an IANA timezone.";
    try {
      Intl.DateTimeFormat("en", { timeZone: timezone });
      return true;
    } catch {
      return "Expected an IANA timezone.";
    }
  }),
);
export type BotTimezone = typeof BotTimezone.Type;
const isScheduledTaskUpsertSchedule = Schema.is(ScheduledTaskUpsertSchedule);
const withSchedule = <const Fields extends Schema.Struct.Fields>(fields: Fields) =>
  Schema.Union([
    Schema.Struct({
      ...fields,
      scheduleKind: Schema.Literal("once"),
      schedule: Schema.Struct({ type: Schema.Literal("once"), runAt: TrimmedNonEmptyString }).check(
        Schema.makeFilter(
          (schedule) =>
            isScheduledTaskUpsertSchedule(schedule) ||
            "Expected an ISO date and time with an offset.",
        ),
      ),
    }),
    Schema.Struct({
      ...fields,
      scheduleKind: Schema.Literal("recurring"),
      schedule: Schema.Union([
        Schema.Struct({
          type: Schema.Literal("interval"),
          everyMs: Schema.Int.check(Schema.isGreaterThanOrEqualTo(MIN_SCHEDULED_TASK_INTERVAL_MS)),
        }),
        Schema.Struct({
          type: Schema.Literal("fixed_time"),
          timeOfDay: TrimmedNonEmptyString.check(Schema.isPattern(/^([01]?\d|2[0-3]):[0-5]\d$/)),
          weekdays: Schema.optionalKey(
            Schema.Array(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 6 }))).check(
              Schema.isMinLength(1),
              Schema.isMaxLength(7),
            ),
          ),
        }),
      ]),
    }),
  ]);
export const BotAutomationDestination = Schema.Union([
  Schema.Struct({ type: Schema.Literal("home") }),
  Schema.Struct({
    type: Schema.Literal("job_chat"),
    jobChatId: Schema.optionalKey(BotChatId),
    jobChatTitle: Schema.optionalKey(BotTitle),
    projectId: Schema.optionalKey(ProjectId),
  }),
]);
export type BotAutomationDestination = typeof BotAutomationDestination.Type;
export const BotOfflinePolicy = Schema.Literals(["skip", "skip_notify"]);
export type BotOfflinePolicy = typeof BotOfflinePolicy.Type;
export const BotAutomationStatus = Schema.Literals(["enabled", "paused"]);
export type BotAutomationStatus = typeof BotAutomationStatus.Type;
export const BotRunStatus = Schema.Literals([
  "queued",
  "running",
  "needs_you",
  "completed",
  "failed",
  "stopped",
  "skipped",
]);
export type BotRunStatus = typeof BotRunStatus.Type;
export const BotTriggerKind = Schema.Literals(["manual", "scheduled", "event"]);
export type BotTriggerKind = typeof BotTriggerKind.Type;
const BotAutomationFields = {
  botId: BotId,
  name: BotName,
  prompt: BotPrompt,
  timezone: BotTimezone,
  destination: BotAutomationDestination,
  enabled: Schema.Boolean,
  bounds: BotRunBounds,
  offlinePolicy: BotOfflinePolicy,
};
export const BotAutomation = withSchedule({
  ...BotAutomationFields,
  id: BotAutomationId,
  nextRunAt: Schema.NullOr(IsoDateTime),
  needsRetarget: Schema.optionalKey(Schema.Boolean),
  lastRunAt: Schema.NullOr(IsoDateTime),
  lastRunStatus: Schema.NullOr(BotRunStatus),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
});
export type BotAutomation = typeof BotAutomation.Type;

export const BotRunConfigSnapshot = Schema.Struct({
  modelSelection: BotModelSelection,
  permissionCeiling: BotPermissionCeiling,
  toolAllowlist: BotToolAllowlist,
  bounds: BotRunBounds,
  timezone: BotTimezone,
  scheduledFor: Schema.NullOr(IsoDateTime),
  prompt: BotPrompt,
  authVersion: NonNegativeInt,
});
export type BotRunConfigSnapshot = typeof BotRunConfigSnapshot.Type;
export const BotRunSummary = Schema.Struct({
  id: BotRunId,
  botId: BotId,
  automationId: Schema.optionalKey(BotAutomationId),
  workerId: Schema.optionalKey(BotWorkerId),
  chatId: BotChatId,
  targetThreadId: ThreadId,
  triggerKind: BotTriggerKind,
  source: Schema.optionalKey(Schema.Literals(["automation", "manual", "worker", "coordinator"])),
  occurrenceId: BotOccurrenceId,
  title: Schema.optionalKey(BotTitle),
  status: BotRunStatus,
  waitingReason: Schema.NullOr(BotWaitingReason),
  resultSummary: Schema.NullOr(Schema.String),
  errorMessage: Schema.NullOr(Schema.String),
  startedAt: Schema.NullOr(IsoDateTime),
  finishedAt: Schema.NullOr(IsoDateTime),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
});
export type BotRunSummary = typeof BotRunSummary.Type;
export const BotRun = Schema.Struct({
  ...BotRunSummary.fields,
  configSnapshot: BotRunConfigSnapshot,
  commandId: Schema.optionalKey(CommandId),
  messageId: Schema.optionalKey(MessageId),
  turnsUsed: Schema.optionalKey(NonNegativeInt),
});
export type BotRun = typeof BotRun.Type;

export const BotTaskFilter = Schema.Literals([
  "all",
  "needs_you",
  "running",
  "waiting",
  "completed",
  "failed",
]);
export type BotTaskFilter = typeof BotTaskFilter.Type;
export const BotPendingTask = Schema.Struct({
  id: RuntimeRequestId,
  chatId: BotChatId,
  threadId: ThreadId,
  status: Schema.Literal("needs_you"),
  waitingReason: Schema.Literals(["approval", "question", "owner_action"]),
  createdAt: IsoDateTime,
});
export type BotPendingTask = typeof BotPendingTask.Type;
export const BotTaskItem = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("run"), run: BotRunSummary }),
  Schema.Struct({ kind: Schema.Literal("worker"), worker: BotWorker }),
  Schema.Struct({ kind: Schema.Literal("runtime_request"), request: BotPendingTask }),
]);
export type BotTaskItem = typeof BotTaskItem.Type;
const BotExternalJobProjectId = ProjectId.check(
  Schema.makeFilter(
    (projectId) => !isBotBackingProjectId(projectId) || "Expected an external project ID.",
  ),
);
export const BotJobWorkspaceTarget = Schema.Union([
  Schema.Struct({ workspaceMode: Schema.Literal("project"), projectId: BotExternalJobProjectId }),
  Schema.Struct({
    workspaceMode: Schema.Literal("bot_workspace"),
    projectId: Schema.optionalKey(Schema.Never),
  }),
]);
export type BotJobWorkspaceTarget = typeof BotJobWorkspaceTarget.Type;
export const BotJobControlState = Schema.Literals(["open", "paused", "cancelled"]);
export type BotJobControlState = typeof BotJobControlState.Type;
export const BotJobTaskStatus = Schema.Literals([
  "running",
  "queued",
  "needs_you",
  "blocked",
  "paused",
  "cancelled",
  "completed",
  "failed",
  "archived",
  "idle",
]);
export type BotJobTaskStatus = typeof BotJobTaskStatus.Type;
export const BotEffectivePermissions = Schema.Struct({
  botPermissionCeiling: BotPermissionCeiling,
  chatPermissionCeiling: BotPermissionCeiling,
  effectiveExecutionPermission: BotPermissionCeiling,
  interactionMode: Schema.Literals(["default", "plan"]),
  effectiveAccessScope: Schema.Literals(["workspace", "host", "revoking"]),
});
export type BotEffectivePermissions = typeof BotEffectivePermissions.Type;
const JobHostRequestId = TrimmedNonEmptyString.check(Schema.isMaxLength(128));
export const BotJobHostGrantSummary = Schema.Struct({
  requestId: JobHostRequestId,
  botId: BotId,
  chatId: BotChatId,
  reason: TrimmedNonEmptyString.check(Schema.isMaxLength(500)),
  intentSummary: Schema.optionalKey(TrimmedNonEmptyString.check(Schema.isMaxLength(500))),
  taskPrompt: Schema.optionalKey(TrimmedNonEmptyString.check(Schema.isMaxLength(12_000))),
  state: Schema.Literals(["requested", "granted", "revoking", "closed"]),
  closeReason: Schema.optionalKey(
    Schema.Literals([
      "completed",
      "denied",
      "revoked",
      "expired",
      "downgraded",
      "cancelled",
      "restarted",
      "failed",
    ]),
  ),
  targetRunId: Schema.optionalKey(RunId),
  expectedJobGeneration: NonNegativeInt,
  scopeEpoch: NonNegativeInt,
  requestedAt: IsoDateTime,
  expiresAt: IsoDateTime,
  confirmedAt: Schema.optionalKey(IsoDateTime),
  revokedAt: Schema.optionalKey(IsoDateTime),
  closedAt: Schema.optionalKey(IsoDateTime),
  teardownUnconfirmed: Schema.Boolean,
});
export type BotJobHostGrantSummary = typeof BotJobHostGrantSummary.Type;

export const BotJobSessionSummary = Schema.Struct({
  chatId: BotChatId,
  threadId: ThreadId,
  title: BotTitle,
  workspaceMode: Schema.Literals(["project", "bot_workspace"]),
  projectId: Schema.optionalKey(BotExternalJobProjectId),
  projectName: Schema.optionalKey(Schema.String),
  controlState: BotJobControlState,
  controlGeneration: NonNegativeInt,
  drainPending: Schema.Boolean,
  status: BotJobTaskStatus,
  blockedReason: Schema.optionalKey(Schema.String),
  latestProgress: Schema.optionalKey(
    Schema.Struct({ text: Schema.String.check(Schema.isMaxLength(240)), at: IsoDateTime }),
  ),
  latestResult: Schema.optionalKey(
    Schema.Struct({ status: Schema.String, summary: Schema.String, at: IsoDateTime }),
  ),
  pendingRequestCount: NonNegativeInt,
  activeWorkerCount: NonNegativeInt,
  totalWorkerCount: NonNegativeInt,
  permissions: BotEffectivePermissions,
  activeHostGrant: Schema.optionalKey(Schema.NullOr(BotJobHostGrantSummary)),
  updatedAt: IsoDateTime,
  archivedAt: Schema.NullOr(IsoDateTime),
}).check(
  Schema.makeFilter((job) =>
    job.workspaceMode === "project"
      ? job.projectId !== undefined || "Expected a project ID for a project Job."
      : (job.projectId === undefined && job.projectName === undefined) ||
        "Standalone Jobs have no external project.",
  ),
);
export type BotJobSessionSummary = typeof BotJobSessionSummary.Type;
export const BotHomeJobReport = Schema.Struct({
  reportId: TrimmedNonEmptyString,
  botId: BotId,
  jobChatId: BotChatId,
  jobTitle: BotTitle,
  projectId: Schema.optionalKey(ProjectId),
  runId: BotRunId,
  eventKind: Schema.Literals(["completed", "failed", "needs_you"]),
  blockedReason: Schema.optionalKey(Schema.String),
  summary: Schema.String,
  pendingRequestId: Schema.optionalKey(RuntimeRequestId),
  createdAt: IsoDateTime,
});
export type BotHomeJobReport = typeof BotHomeJobReport.Type;
export const BotThreadReferenceId = botIdBrand("BotThreadReferenceId");
export type BotThreadReferenceId = typeof BotThreadReferenceId.Type;
export const BotAcceptanceDeliveryId = botIdBrand("BotAcceptanceDeliveryId");
export type BotAcceptanceDeliveryId = typeof BotAcceptanceDeliveryId.Type;

export const BotThreadReferenceGrant = Schema.Struct({
  referenceId: BotThreadReferenceId,
  botId: BotId,
  homeChatId: BotChatId,
  targetEnvironmentId: EnvironmentId,
  targetThreadId: ThreadId,
  targetProjectId: ProjectId,
  targetTitle: Schema.optionalKey(Schema.String),
  sourceMessageId: MessageId,
  sourceContextId: ComposerContextId,
  readGranted: Schema.Boolean,
  deliveryGranted: Schema.Boolean,
  deliveryConsumedAt: Schema.NullOr(IsoDateTime),
  createdAt: IsoDateTime,
  expiresAt: IsoDateTime,
  revokedAt: Schema.NullOr(IsoDateTime),
  revokedReason: Schema.NullOr(Schema.String),
});
export type BotThreadReferenceGrant = typeof BotThreadReferenceGrant.Type;

const BotAcceptanceStatus = Schema.Literals([
  "pending",
  "queued",
  "delivered",
  "awaiting_verdict",
  "approved",
  "changes_requested",
  "failed",
  "revoked",
]);
const BotAcceptanceVerdict = Schema.Literals(["approved", "changes_requested"]);
const acceptanceText = TrimmedNonEmptyString.check(Schema.isMaxLength(4096));
export const BotAcceptancePayload = Schema.Struct({
  referenceId: BotThreadReferenceId,
  idempotencyKey: BotClientRequestId.check(Schema.isMaxLength(128)),
  summary: acceptanceText,
  changes: acceptanceText,
  testResults: acceptanceText,
  acceptanceCriteria: acceptanceText,
});
export type BotAcceptancePayload = typeof BotAcceptancePayload.Type;
export const BotAcceptanceDelivery = Schema.Struct({
  ...BotAcceptancePayload.fields,
  deliveryId: BotAcceptanceDeliveryId,
  botId: BotId,
  homeChatId: BotChatId,
  targetThreadId: ThreadId,
  targetProjectId: ProjectId,
  targetMessageId: Schema.NullOr(MessageId),
  targetRunId: Schema.NullOr(RunId),
  status: BotAcceptanceStatus,
  verdictNote: Schema.NullOr(Schema.String),
  verdictBy: Schema.NullOr(AuthSessionId),
  verdictUpdatedAt: Schema.NullOr(IsoDateTime),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
});
export type BotAcceptanceDelivery = typeof BotAcceptanceDelivery.Type;
export const BotThreadReferenceInput = Schema.Struct({
  botId: BotId,
  referenceId: BotThreadReferenceId,
});
export type BotThreadReferenceInput = typeof BotThreadReferenceInput.Type;
export const BotRecordAcceptanceVerdictInput = Schema.Struct({
  botId: BotId,
  deliveryId: BotAcceptanceDeliveryId,
  verdict: BotAcceptanceVerdict,
  note: Schema.optionalKey(acceptanceText),
});
export type BotRecordAcceptanceVerdictInput = typeof BotRecordAcceptanceVerdictInput.Type;
export const BotSetChatInteractionModeInput = Schema.Struct({
  botId: BotId,
  chatId: BotChatId,
  interactionMode: Schema.Literals(["plan", "default"]),
});
export type BotSetChatInteractionModeInput = typeof BotSetChatInteractionModeInput.Type;

export const BotCoordinatorReason = Schema.Literals([
  "interactive_home_required",
  "project_not_authorized",
  "reference_required",
  "invalid_reference",
  "cross_host",
  "grant_revoked",
  "grant_expired",
  "target_archived",
  "target_deleted",
  "plan_mode",
  "read_only_policy",
  "delivery_not_authorized",
  "idempotency_conflict",
  "invalid_request",
  "internal",
]);
export type BotCoordinatorReason = typeof BotCoordinatorReason.Type;
const BotCoordinatorToolErrorFields = {
  reason: BotCoordinatorReason,
  message: Schema.String,
  action: Schema.optionalKey(Schema.String),
  retryable: Schema.optionalKey(Schema.Boolean),
};
export const BotCoordinatorToolError = Schema.Union([
  Schema.Struct({
    ok: Schema.Literal(false),
    error: Schema.Literal(true),
    ...BotCoordinatorToolErrorFields,
  }),
  Schema.Struct({ isError: Schema.Literal(true), ...BotCoordinatorToolErrorFields }),
]);

export const BotMcpRuntimeServerName = Schema.Union([McpServerName, Schema.Literal("t3-code")]);
export const BotMcpRuntimeFailureReason = Schema.Literals([
  "http_error",
  "timeout",
  "disconnected",
  "protocol_error",
  "tool_validation_failed",
]);
export const BotMcpRuntimeHttpStatus = Schema.Int.check(
  Schema.isBetween({ minimum: 100, maximum: 599 }),
);
export const BotMcpRuntimeServerStatus = Schema.Struct({
  serverName: BotMcpRuntimeServerName,
  status: Schema.Literals(["available", "unavailable"]),
  reason: Schema.optionalKey(BotMcpRuntimeFailureReason),
  httpStatus: Schema.optionalKey(BotMcpRuntimeHttpStatus),
  retryable: Schema.Boolean,
  isBuiltinGateway: Schema.Boolean,
  checkedAt: IsoDateTime,
});
export type BotMcpRuntimeServerStatus = typeof BotMcpRuntimeServerStatus.Type;

export const BotDetail = Schema.Struct({
  ...BotAvailabilityFields,
  ...BotProjectAuthorizationFields,
  bot: BotRecord,
  chats: Schema.Array(BotChat),
  workers: Schema.Array(BotWorker),
  items: Schema.Array(BotTaskItem),
  homeJobReports: Schema.optionalKey(Schema.Array(BotHomeJobReport)),
  mcpRuntimeStatus: Schema.optionalKey(
    Schema.Array(BotMcpRuntimeServerStatus).check(Schema.isMaxLength(64)),
  ),
  homePermissions: Schema.optionalKey(BotEffectivePermissions),
  jobSessions: Schema.optionalKey(Schema.Array(BotJobSessionSummary)),
  threadReferences: Schema.optionalKey(Schema.Array(BotThreadReferenceGrant)),
  acceptanceDeliveries: Schema.optionalKey(Schema.Array(BotAcceptanceDelivery)),
  memoryFiles: Schema.Array(BotMemoryFile),
  automations: Schema.Array(BotAutomation),
});
export type BotDetail = typeof BotDetail.Type;

export const BotThreadAssignment = Schema.Struct({
  environmentId: EnvironmentId,
  threadId: ThreadId,
  botId: BotId,
  botName: BotRecord.fields.name,
  chatId: BotChatId,
  authorityEpoch: NonNegativeInt,
});
export type BotThreadAssignment = typeof BotThreadAssignment.Type;

export const BotThreadAuthority = Schema.Struct({
  environmentId: EnvironmentId,
  threadId: ThreadId,
  authorityEpoch: NonNegativeInt,
  assignment: Schema.NullOr(BotThreadAssignment),
});
export type BotThreadAuthority = typeof BotThreadAuthority.Type;

export const BotThreadBusyReason = Schema.Literals([
  "runtime_request_pending",
  "turn_active",
  "tool_call_active",
  "workspace_preparation_pending",
  "worker_active",
  "child_work_active",
  "handoff_pending",
  "effect_settling",
  "provider_work_active",
]);
export const BotThreadEligibilityReason = Schema.Literals([
  "inactive_project",
  "other_authority",
  "guest_link_open",
]);
export const BotThreadBlockingReason = Schema.Union([
  BotThreadBusyReason,
  BotThreadEligibilityReason,
]);
export type BotThreadBlockingReason = typeof BotThreadBlockingReason.Type;

export const BotListEligibleBotsInput = Schema.Struct({ threadId: ThreadId });
export const BotEligiblePreview = Schema.Struct({
  botId: BotId,
  botName: BotRecord.fields.name,
  role: BotRecord.fields.role,
  providerDriver: ProviderDriverKind,
  frozenModelSelection: BotModelSelection,
  effectiveCeiling: BotPermissionCeiling,
  confirmationVersion: TrimmedNonEmptyString,
});
export const BotListEligibleBotsResult = Schema.Struct({
  ...BotThreadAuthority.fields,
  projectId: ProjectId,
  busyReasonCode: Schema.NullOr(BotThreadBusyReason),
  eligibilityReasonCode: Schema.NullOr(BotThreadEligibilityReason),
  eligibleBots: Schema.Array(BotEligiblePreview),
});
export type BotEligiblePreview = typeof BotEligiblePreview.Type;
const BotAssignmentIneligibleReason = Schema.Literals([
  "project_not_authorized",
  "paused",
  "provider_incompatible",
  "thread_busy",
  "inactive_project",
  "other_authority",
  "guest_link_open",
  "already_assigned",
]);
export const BotPreviewThreadAssignmentResult = Schema.Struct({
  ...BotListEligibleBotsResult.fields,
  candidates: Schema.Array(
    Schema.Struct({
      botId: BotId,
      botName: BotRecord.fields.name,
      role: BotRecord.fields.role,
      ineligibleReason: Schema.NullOr(BotAssignmentIneligibleReason),
      canAuthorizeProject: Schema.Boolean,
      preview: Schema.optionalKey(BotEligiblePreview),
    }),
  ),
});

export type BotPreviewThreadAssignmentResult = typeof BotPreviewThreadAssignmentResult.Type;

const authorityChangeFields = {
  threadId: ThreadId,
  clientRequestId: BotClientRequestId,
  expectedAuthorityEpoch: NonNegativeInt,
};
const authorityTargetFields = {
  expectedConfirmationVersion: TrimmedNonEmptyString,
  ceiling: Schema.optionalKey(BotPermissionCeiling),
};
export const BotAssignThreadInput = Schema.Struct({
  ...authorityChangeFields,
  ...authorityTargetFields,
  botId: BotId,
  authorizeProject: Schema.optionalKey(Schema.Boolean),
});
export type BotAssignThreadInput = typeof BotAssignThreadInput.Type;
export const BotUnassignThreadInput = Schema.Struct({
  ...authorityChangeFields,
  expectedChatId: BotChatId,
});
export type BotUnassignThreadInput = typeof BotUnassignThreadInput.Type;
export const BotTransferThreadInput = Schema.Struct({
  ...BotUnassignThreadInput.fields,
  ...authorityTargetFields,
  targetBotId: BotId,
});
export type BotTransferThreadInput = typeof BotTransferThreadInput.Type;

export const BotIndexSnapshot = Schema.Struct({
  type: Schema.Literal("snapshot"),
  revision: NonNegativeInt,
  bots: Schema.Array(BotSummary),
  assignments: Schema.optionalKey(Schema.Array(BotThreadAssignment)),
  deletedBackingProjectIds: Schema.optionalKey(Schema.Array(ProjectId)),
});
export type BotIndexSnapshot = typeof BotIndexSnapshot.Type;
export const BotIndexDelta = Schema.Struct({
  type: Schema.Literal("delta"),
  fromRevision: NonNegativeInt,
  revision: NonNegativeInt,
  upserted: Schema.Array(BotSummary),
  removed: Schema.Array(BotId),
  authorityChanges: Schema.optionalKey(Schema.Array(BotThreadAuthority)),
  availabilityChanged: Schema.optionalKey(Schema.Literal(true)),
  deletedBackingProjectIds: Schema.optionalKey(Schema.Array(ProjectId)),
});
export type BotIndexDelta = typeof BotIndexDelta.Type;
export const BotIndexEvent = Schema.Union([BotIndexSnapshot, BotIndexDelta]);
export type BotIndexEvent = typeof BotIndexEvent.Type;

export const BotAvatarGenerationFailureReason = Schema.Literals([
  "cancelled",
  "timeout",
  "generation_failed",
  "harness_unavailable",
]);
export type BotAvatarGenerationFailureReason = typeof BotAvatarGenerationFailureReason.Type;

export const BotMcpCompatibilityReason = Schema.Literals([
  "gateway_disabled",
  "gateway_unavailable",
  "server_not_found",
  "server_disabled",
  "missing_secret",
  "invalid_command",
  "invalid_destination",
  "transport_unsupported",
  "provider_unsupported",
  "project_config_untrusted",
  "policy_blocked",
  "server_limit_exceeded",
]);
export type BotMcpCompatibilityReason = typeof BotMcpCompatibilityReason.Type;

export const BotMcpServerCompatibility = Schema.Struct({
  name: Schema.String,
  transport: Schema.optionalKey(Schema.Literals(["http", "stdio"])),
  status: Schema.Literals(["supported", "unsupported"]),
  reason: Schema.optionalKey(BotMcpCompatibilityReason),
  affectedProjectIds: Schema.optionalKey(Schema.Array(ProjectId)),
});
export type BotMcpServerCompatibility = typeof BotMcpServerCompatibility.Type;

export const BotMcpCompatibilityReport = Schema.Struct({
  servers: Schema.Array(BotMcpServerCompatibility),
  selectionError: Schema.optionalKey(BotMcpCompatibilityReason),
  maxServers: Schema.optionalKey(PositiveInt),
});
export type BotMcpCompatibilityReport = typeof BotMcpCompatibilityReport.Type;

export const BotSkillCompatibilityReason = Schema.Literals([
  "too_large",
  "unreadable",
  "not_found",
  "invalid_file",
  "changed_since_pin",
]);
export type BotSkillCompatibilityReason = typeof BotSkillCompatibilityReason.Type;

export const BotSkillCompatibility = Schema.Struct({
  name: Schema.String,
  sizeBytes: Schema.optionalKey(NonNegativeInt),
  maxBytes: PositiveInt,
  status: Schema.Literals(["supported", "unsupported"]),
  reason: Schema.optionalKey(BotSkillCompatibilityReason),
});
export type BotSkillCompatibility = typeof BotSkillCompatibility.Type;

export const BotSkillCompatibilityReport = Schema.Struct({
  skills: Schema.Array(BotSkillCompatibility),
  maxBytes: PositiveInt,
});
export type BotSkillCompatibilityReport = typeof BotSkillCompatibilityReport.Type;

export class Y3BotsError extends Schema.TaggedError<Y3BotsError>()("Y3BotsError", {
  reason: Schema.optionalKey(BotProviderCapabilityReason),
  mcpIssues: Schema.optionalKey(Schema.Array(BotMcpServerCompatibility)),
  skillIssues: Schema.optionalKey(Schema.Array(BotSkillCompatibility)),
  avatarGenerationReason: Schema.optionalKey(BotAvatarGenerationFailureReason),
  blockingReasonCode: Schema.optionalKey(BotThreadBlockingReason),
  authorizationReason: Schema.optionalKey(Schema.Literal("project_not_authorized")),
  homeAuthorizationChanged: Schema.optionalKey(Schema.Literal(true)),
  coordinatorReason: Schema.optionalKey(BotCoordinatorReason),
  code: Schema.Literals([
    "disabled",
    "not_found",
    "invalid_input",
    "forbidden",
    "invalid_transition",
    "impact_changed",
    "confirmation_mismatch",
    "deleted",
    "conflict",
    "revision_conflict",
    "unsafe_memory",
    "queue_full",
    "unavailable",
    "internal",
  ]),
  botId: Schema.optionalKey(BotId),
  detail: Schema.optionalKey(Schema.String),
  queue: Schema.optionalKey(
    Schema.Struct({
      automationId: BotAutomationId,
      clientRequestId: BotClientRequestId,
      maxQueueDepth: NonNegativeInt,
    }),
  ),
}) {
  override get message(): string {
    return this.detail ?? `Y3 Bots: ${this.code}`;
  }
}

const EmptyInput = Schema.Struct({});
export const BotIdInput = Schema.Struct({ botId: BotId });
export const BotRevokeHostAccessInput = Schema.Struct({
  ...BotIdInput.fields,
  expectedUpdatedAt: IsoDateTime,
});
export type BotRevokeHostAccessInput = typeof BotRevokeHostAccessInput.Type;
export const BotGrantHostAccessInput = Schema.Struct({
  ...BotRevokeHostAccessInput.fields,
  confirmed: Schema.optionalKey(Schema.Boolean),
});
export type BotGrantHostAccessInput = typeof BotGrantHostAccessInput.Type;
export const BotChatIdInput = Schema.Struct({ botId: BotId, chatId: BotChatId });
export const BotRequestJobHostAccessInput = Schema.Struct({
  chatId: BotChatId,
  reason: BotJobHostGrantSummary.fields.reason,
  taskPrompt: TrimmedNonEmptyString.check(Schema.isMaxLength(12_000)),
  idempotencyKey: BotClientRequestId.check(Schema.isMaxLength(128)),
});
export const BotConfirmJobHostAccessInput = Schema.Struct({
  ...BotChatIdInput.fields,
  requestId: JobHostRequestId,
  expectedScopeEpoch: NonNegativeInt,
  expectedJobGeneration: NonNegativeInt,
  expectedUpdatedAt: IsoDateTime,
});
export const BotDenyJobHostAccessInput = Schema.Struct({
  ...BotChatIdInput.fields,
  requestId: JobHostRequestId,
  expectedJobGeneration: Schema.optionalKey(NonNegativeInt),
});
export const BotRevokeJobHostAccessInput = Schema.Struct({
  ...BotChatIdInput.fields,
  requestId: Schema.optionalKey(JobHostRequestId),
});
export const BotJobControlInput = Schema.Struct({
  ...BotChatIdInput.fields,
  expectedGeneration: Schema.optionalKey(NonNegativeInt),
});
export const BotResumeJobInput = Schema.Struct({
  ...BotJobControlInput.fields,
  text: TrimmedNonEmptyString.check(Schema.isMaxLength(12_000)),
  idempotencyKey: Schema.optionalKey(BotClientRequestId.check(Schema.isMaxLength(128))),
});
const PageFields = {
  cursor: Schema.optionalKey(TrimmedNonEmptyString.check(Schema.isMaxLength(512))),
  limit: Schema.optionalKey(PositiveInt.check(Schema.isLessThanOrEqualTo(100))),
};
const page = <S extends Schema.Top>(item: S) =>
  Schema.Struct({ items: Schema.Array(item), nextCursor: Schema.NullOr(TrimmedNonEmptyString) });
export const BotListResult = Schema.Struct({
  revision: NonNegativeInt,
  bots: Schema.Array(BotSummary),
  assignments: Schema.optionalKey(Schema.Array(BotThreadAssignment)),
  deletedBackingProjectIds: Schema.optionalKey(Schema.Array(ProjectId)),
});
const BotCreateRequestId = BotClientRequestId.check(Schema.isMaxLength(128));
const BotCreateFields = {
  ...BotIdentityFields,
  clientRequestId: Schema.optionalKey(BotCreateRequestId),
  role: Schema.optionalKey(BotRole),
  permissionCeiling: Schema.optionalKey(BotPermissionCeiling),
  enabledSkills: Schema.optionalKey(ToolIds),
  enabledMcpServers: Schema.optionalKey(ToolIds),
  hostEnvironmentId: EnvironmentId,
  soul: Schema.optionalKey(BotMemoryContent),
};
export const BotCreateInput = Schema.Union([
  Schema.Struct({
    ...BotCreateFields,
    authorizedProjectIds: Schema.optionalKey(Schema.Array(ProjectId)),
    workspaceMode: Schema.optionalKey(Schema.Literal("isolated")),
    projectId: Schema.optionalKey(Schema.Never),
  }),
  Schema.Struct({
    ...BotCreateFields,
    workspaceMode: Schema.Literal("project"),
    projectId: ProjectId,
    authorizedProjectIds: Schema.optionalKey(Schema.Array(ProjectId)),
  }),
]);
export const BotCheckMcpCompatibilityInput = Schema.Struct({
  botId: Schema.optionalKey(BotId),
  providerInstanceId: Schema.optionalKey(ProviderInstanceId),
  model: Schema.optionalKey(TrimmedNonEmptyString),
  permissionCeiling: Schema.optionalKey(BotPermissionCeiling),
  authorizedProjectIds: Schema.optionalKey(Schema.Array(ProjectId)),
  selectedServers: ToolIds,
});
export type BotCheckMcpCompatibilityInput = typeof BotCheckMcpCompatibilityInput.Type;

export const BotCheckSkillCompatibilityInput = Schema.Struct({
  botId: Schema.optionalKey(BotId),
  providerInstanceId: Schema.optionalKey(ProviderInstanceId),
  authorizedProjectIds: Schema.optionalKey(Schema.Array(ProjectId)),
  selectedSkills: ToolIds,
});
export type BotCheckSkillCompatibilityInput = typeof BotCheckSkillCompatibilityInput.Type;

export const BotGetCreateReceiptInput = Schema.Struct({ clientRequestId: BotCreateRequestId });
export type BotGetCreateReceiptInput = typeof BotGetCreateReceiptInput.Type;
export const BotCreateReceipt = Schema.Union([
  Schema.Struct({ status: Schema.Literal("missing") }),
  Schema.Struct({ status: Schema.Literal("created"), bot: BotDetail }),
  Schema.Struct({ status: Schema.Literal("deleted"), botId: BotId }),
]);
export type BotCreateReceipt = typeof BotCreateReceipt.Type;
export const BotUpdateInput = Schema.Struct({
  botId: BotId,
  expectedAuthVersion: Schema.optionalKey(Schema.Int),
  expectedUpdatedAt: Schema.optionalKey(IsoDateTime),
  reauthorizeSkills: Schema.optionalKey(Schema.Literal(true)),
  name: Schema.optionalKey(BotName),
  avatar: Schema.optionalKey(BotAvatar),
  role: Schema.optionalKey(BotRole),
  defaultModelSelection: Schema.optionalKey(BotModelSelection),
  modelSyncScope: Schema.optionalKey(Schema.Literals(["home_only", "home_and_idle_jobs"])),
  permissionCeiling: Schema.optionalKey(BotPermissionCeiling),
  enabledSkills: Schema.optionalKey(ToolIds),
  enabledMcpServers: Schema.optionalKey(ToolIds),
});
export const BotModelSyncReport = Schema.Struct({
  home: Schema.Literals(["applied", "pending", "unchanged", "failed"]),
  jobs: Schema.Array(
    Schema.Struct({
      chatId: BotChatId,
      title: Schema.String,
      status: Schema.Literals([
        "synced",
        "already_current",
        "busy",
        "pending_approval",
        "incompatible",
        "unavailable",
        "failed",
      ]),
      reason: Schema.optionalKey(Schema.String),
    }),
  ),
});
export type BotModelSyncReport = typeof BotModelSyncReport.Type;
export const BotUpdateResult = Schema.Struct({
  ...BotRecord.fields,
  modelSync: Schema.optionalKey(BotModelSyncReport),
});
export const BotDeleteInput = Schema.Struct({
  botId: BotId,
  confirmName: Schema.NonEmptyString.check(Schema.isMaxLength(100)),
});
export const BotProjectAuthorizationInput = Schema.Struct({ botId: BotId, projectId: ProjectId });
export type BotProjectAuthorizationInput = typeof BotProjectAuthorizationInput.Type;
export const BotAuthorizeProjectInput = Schema.Struct({
  ...BotProjectAuthorizationInput.fields,
  confirmed: Schema.Literal(true),
});
export type BotAuthorizeProjectInput = typeof BotAuthorizeProjectInput.Type;
export const BotPreservedWorktree = Schema.Struct({
  path: TrimmedNonEmptyString,
  reasons: Schema.Array(Schema.String),
  branch: Schema.optionalKey(Schema.NullOr(Schema.String)),
  prUrl: Schema.optionalKey(Schema.NullOr(Schema.String)),
});
export type BotPreservedWorktree = typeof BotPreservedWorktree.Type;
export const BotDeletionReport = Schema.Struct({
  jobId: TrimmedNonEmptyString,
  botId: BotId,
  status: Schema.Literals(["running", "completed", "failed"]),
  preservedWorktrees: Schema.Array(BotPreservedWorktree),
  completedSteps: Schema.Array(Schema.String),
  lastError: Schema.optionalKey(Schema.NullOr(Schema.String)),
  updatedAt: IsoDateTime,
});
export type BotDeletionReport = typeof BotDeletionReport.Type;
export const BotGetDeletionReportInput = Schema.Struct({ jobId: BotDeletionReport.fields.jobId });
export const BotListDeletionReportsInput = Schema.Struct({ botId: Schema.optionalKey(BotId) });
export const BotDeleteResult = Schema.Struct({
  ...BotIdInput.fields,
  report: Schema.optionalKey(BotDeletionReport),
});
export const BotRenameChatInput = Schema.Struct({
  ...BotChatIdInput.fields,
  title: BotTitle,
  clientRequestId: Schema.optionalKey(BotClientRequestId),
});
export type BotRenameChatInput = typeof BotRenameChatInput.Type;
export const BotChatDeletePreview = Schema.Struct({
  ...BotChatIdInput.fields,
  disposition: Schema.Literals(["deletable", "home_protected", "assigned_unassign_only"]),
  impactVersion: TrimmedNonEmptyString,
  activeRuns: NonNegativeInt,
  queuedMessages: NonNegativeInt,
  workers: NonNegativeInt,
  automations: NonNegativeInt,
  worktrees: Schema.Array(
    Schema.Struct({
      ...BotPreservedWorktree.fields,
      disposition: Schema.Literals(["reclaimable", "preserve", "unverified"]),
    }),
  ),
});
export type BotChatDeletePreview = typeof BotChatDeletePreview.Type;
export const BotDeleteChatInput = Schema.Struct({
  ...BotChatIdInput.fields,
  impactVersion: BotChatDeletePreview.fields.impactVersion,
  clientRequestId: BotClientRequestId,
});
export type BotDeleteChatInput = typeof BotDeleteChatInput.Type;
export const BotChatDeletionReport = Schema.Struct({
  ...BotChatIdInput.fields,
  deletionId: TrimmedNonEmptyString,
  status: BotDeletionReport.fields.status,
  preservedWorktrees: BotDeletionReport.fields.preservedWorktrees,
  completedSteps: BotDeletionReport.fields.completedSteps,
  lastError: BotDeletionReport.fields.lastError,
  updatedAt: IsoDateTime,
});
export type BotChatDeletionReport = typeof BotChatDeletionReport.Type;
export const BotGetChatDeletionReportInput = Schema.Struct({
  ...BotChatIdInput.fields,
  deletionId: Schema.optionalKey(BotChatDeletionReport.fields.deletionId),
});
export type BotGetChatDeletionReportInput = typeof BotGetChatDeletionReportInput.Type;
export const BotCreateChatInput = Schema.Struct({
  ...BotIdInput.fields,
  title: Schema.optionalKey(BotTitle),
  projectId: Schema.optionalKey(ProjectId),
  modelSelection: Schema.optionalKey(BotModelSelection),
  permissionCeiling: Schema.optionalKey(BotPermissionCeiling),
});
export const BotMarkChatReadInput = Schema.Struct({
  ...BotChatIdInput.fields,
  readThrough: IsoDateTime,
});
export const BotMigrateChatRuntimeInput = Schema.Struct({
  ...BotChatIdInput.fields,
  modelSelection: Schema.optionalKey(BotModelSelection),
  useBotDefault: Schema.optionalKey(Schema.Boolean),
  expectedAuthorityEpoch: Schema.optionalKey(NonNegativeInt),
  expectedUpdatedAt: Schema.optionalKey(IsoDateTime),
  permissionCeiling: Schema.optionalKey(BotPermissionCeiling),
}).check(
  Schema.makeFilter(
    (input) =>
      input.useBotDefault !== true ||
      input.modelSelection === undefined ||
      "Choose either the Bot default or an explicit model.",
  ),
);
export const BotSendChatMessageInput = Schema.Struct({
  ...BotChatIdInput.fields,
  clientRequestId: BotClientRequestId,
  text: BotPrompt,
});
export const BotListTasksInput = Schema.Struct({
  ...BotIdInput.fields,
  ...PageFields,
  filter: Schema.optionalKey(BotTaskFilter),
  chatId: Schema.optionalKey(BotChatId),
});
export const BotListTasksResult = page(BotTaskItem);
export const BotListMemoryFilesResult = Schema.Struct({ files: Schema.Array(BotMemoryFile) });
export const BotMemoryFileInput = Schema.Struct({
  ...BotIdInput.fields,
  path: BotMemoryPath,
});
export const BotReadMemoryFileResult = Schema.Struct({
  ...BotMemoryFile.fields,
  content: BotMemoryContent,
});
export const BotWriteMemoryFileInput = Schema.Struct({
  ...BotMemoryFileInput.fields,
  content: BotMemoryContent,
  expectedRevision: BotMemoryRevisionId,
  summary: Schema.optionalKey(BotMemorySummary),
});
export const BotCreateMemoryTopicInput = Schema.Struct({
  ...BotIdInput.fields,
  slug: BotMemoryTopicSlug,
  projectId: Schema.optionalKey(ProjectId),
  content: BotMemoryContent,
  summary: Schema.optionalKey(BotMemorySummary),
});
export const BotListMemoryRevisionsInput = Schema.Struct({
  ...BotMemoryFileInput.fields,
  ...PageFields,
});
export const BotListMemoryRevisionsResult = page(BotMemoryRevisionSummary);
export const BotGetMemoryRevisionInput = Schema.Struct({
  ...BotMemoryFileInput.fields,
  revisionId: BotMemoryRevisionId,
});
export const BotRollbackMemoryFileInput = Schema.Struct({
  ...BotGetMemoryRevisionInput.fields,
  expectedRevision: BotMemoryRevisionId,
  summary: Schema.optionalKey(BotMemorySummary),
});
export const BotMemoryMutationResult = Schema.Struct({
  file: BotMemoryFile,
  revision: BotMemoryRevisionSummary,
});
export const BotUpsertAutomationInput = withSchedule({
  ...BotAutomationFields,
  id: Schema.optionalKey(BotAutomationId),
  enabled: Schema.optionalKey(Schema.Boolean),
  offlinePolicy: Schema.optionalKey(BotOfflinePolicy),
});
export const BotAutomationIdInput = Schema.Struct({
  ...BotIdInput.fields,
  automationId: BotAutomationId,
});
export const BotSetAutomationEnabledInput = Schema.Struct({
  ...BotAutomationIdInput.fields,
  enabled: Schema.Boolean,
});
export const BotRunAutomationNowInput = Schema.Struct({
  ...BotAutomationIdInput.fields,
  clientRequestId: BotClientRequestId,
});
export const BotListRunsInput = Schema.Struct({
  scope: Schema.optionalKey(Schema.Literals(["automation", "worker_followup"])),
  ...BotIdInput.fields,
  ...PageFields,
  automationId: Schema.optionalKey(BotAutomationId),
  chatId: Schema.optionalKey(BotChatId),
});
export const BotListRunsResult = page(BotRun);
export const BotRunIdInput = Schema.Struct({ ...BotIdInput.fields, runId: BotRunId });
export const BotDelegateWorkerInput = Schema.Struct({
  ...BotChatIdInput.fields,
  clientRequestId: BotClientRequestId,
  title: BotTitle,
  prompt: BotPrompt,
  modelSelection: BotModelSelection,
  projectId: Schema.optionalKey(ProjectId),
  permissionCeiling: Schema.optionalKey(BotPermissionCeiling),
});
export const BotWorkerIdInput = Schema.Struct({ ...BotIdInput.fields, workerId: BotWorkerId });

export const BotRetryMcpRuntimeInput = Schema.Struct({
  ...BotIdInput.fields,
  chatId: Schema.optionalKey(BotChatId),
  serverName: Schema.optionalKey(BotMcpRuntimeServerName),
});
export type BotRetryMcpRuntimeInput = typeof BotRetryMcpRuntimeInput.Type;

export type BotIdInput = typeof BotIdInput.Type;
export type BotChatIdInput = typeof BotChatIdInput.Type;
export type BotListResult = typeof BotListResult.Type;
export type BotCreateInput = typeof BotCreateInput.Type;
export type BotUpdateInput = typeof BotUpdateInput.Type;
export type BotDeleteInput = typeof BotDeleteInput.Type;
export type BotCreateChatInput = typeof BotCreateChatInput.Type;
export type BotMarkChatReadInput = typeof BotMarkChatReadInput.Type;
export type BotMigrateChatRuntimeInput = typeof BotMigrateChatRuntimeInput.Type;
export type BotSendChatMessageInput = typeof BotSendChatMessageInput.Type;
export type BotListTasksInput = typeof BotListTasksInput.Type;
export type BotListTasksResult = typeof BotListTasksResult.Type;
export type BotListMemoryFilesResult = typeof BotListMemoryFilesResult.Type;
export type BotMemoryFileInput = typeof BotMemoryFileInput.Type;
export type BotReadMemoryFileResult = typeof BotReadMemoryFileResult.Type;
export type BotWriteMemoryFileInput = typeof BotWriteMemoryFileInput.Type;
export type BotCreateMemoryTopicInput = typeof BotCreateMemoryTopicInput.Type;
export type BotListMemoryRevisionsInput = typeof BotListMemoryRevisionsInput.Type;
export type BotListMemoryRevisionsResult = typeof BotListMemoryRevisionsResult.Type;
export type BotGetMemoryRevisionInput = typeof BotGetMemoryRevisionInput.Type;
export type BotRollbackMemoryFileInput = typeof BotRollbackMemoryFileInput.Type;
export type BotMemoryMutationResult = typeof BotMemoryMutationResult.Type;
export type BotUpsertAutomationInput = typeof BotUpsertAutomationInput.Type;
export type BotAutomationIdInput = typeof BotAutomationIdInput.Type;
export type BotSetAutomationEnabledInput = typeof BotSetAutomationEnabledInput.Type;
export type BotRunAutomationNowInput = typeof BotRunAutomationNowInput.Type;
export type BotListRunsInput = typeof BotListRunsInput.Type;
export type BotListRunsResult = typeof BotListRunsResult.Type;
export type BotRunIdInput = typeof BotRunIdInput.Type;
export type BotDelegateWorkerInput = typeof BotDelegateWorkerInput.Type;
export type BotWorkerIdInput = typeof BotWorkerIdInput.Type;

export const BotRolePresetId = botIdBrand("BotRolePresetId");
export type BotRolePresetId = typeof BotRolePresetId.Type;
export const BotAvatarCandidateId = botIdBrand("BotAvatarCandidateId");
export type BotAvatarCandidateId = typeof BotAvatarCandidateId.Type;
export const BotCreateProposalId = botIdBrand("BotCreateProposalId");
export type BotCreateProposalId = typeof BotCreateProposalId.Type;

const BotRolePresetFields = {
  name: BotName,
  description: Schema.String.check(Schema.isMaxLength(2048)),
  avatar: BotAvatar,
  avatarStylePrompt: Schema.optionalKey(BotPrompt),
  soul: BotMemoryContent,
  enabledSkills: ToolIds,
  enabledMcpServers: ToolIds,
  permissionCeiling: BotPermissionCeiling,
  preferredModelSelection: Schema.optionalKey(BotModelSelection),
};
export const BotRolePreset = Schema.Struct({
  ...BotRolePresetFields,
  id: BotRolePresetId,
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
});
export const BotUpsertRolePresetInput = Schema.Struct({
  ...BotRolePresetFields,
  id: Schema.optionalKey(BotRolePresetId),
  soul: Schema.optionalKey(BotMemoryContent),
  enabledSkills: Schema.optionalKey(ToolIds),
  enabledMcpServers: Schema.optionalKey(ToolIds),
  permissionCeiling: Schema.optionalKey(BotPermissionCeiling),
});
export const BotRolePresetIdInput = Schema.Struct({ id: BotRolePresetId });
export const BotDuplicateRolePresetInput = Schema.Struct({
  ...BotRolePresetIdInput.fields,
  name: Schema.optionalKey(BotName),
});

export const BotImageGenMode = Schema.Literals(["builtin_local", "harness", "custom_api"]);
const BotImageGenHarnessSelection = Schema.Struct({
  providerInstanceId: ProviderInstanceId,
  model: TrimmedNonEmptyString.check(Schema.isMaxLength(256)),
});
const BotCustomImageApi = Schema.Struct({
  protocol: Schema.Literal("openai_compatible"),
  baseUrl: TrimmedNonEmptyString.check(Schema.isMaxLength(2048)),
  model: TrimmedNonEmptyString.check(Schema.isMaxLength(256)),
  stylePrompt: Schema.optionalKey(BotPrompt),
  size: Schema.optionalKey(Schema.Literals(["256x256", "512x512", "1024x1024"])),
});
export const BotImageGenConfig = Schema.Struct({
  mode: BotImageGenMode,
  harnessSelection: Schema.optionalKey(BotImageGenHarnessSelection),
  customApi: Schema.optionalKey(BotCustomImageApi),
});
export const BotImageGenConfigView = Schema.Struct({
  ...BotImageGenConfig.fields,
  customApi: Schema.optionalKey(
    Schema.Struct({ ...BotCustomImageApi.fields, hasApiKey: Schema.Boolean }),
  ),
});
export const BotSaveImageGenConfigInput = Schema.Struct({
  ...BotImageGenConfig.fields,
  apiKeyAction: Schema.Literals(["keep", "replace", "clear"]),
  // Reject malformed secrets in the handler so RPC decode errors cannot quote them.
  apiKey: Schema.optionalKey(Schema.Unknown),
});
export const BotAvatarCapabilities = Schema.Struct({
  harnesses: Schema.Array(
    Schema.Struct({
      ...BotImageGenHarnessSelection.fields,
      label: TrimmedNonEmptyString,
      mode: Schema.Literals(["standalone", "session_artifact"]),
    }),
  ),
  builtinLocalAvailable: Schema.Literal(true),
  imageGenConfig: BotImageGenConfigView,
});
export const BOT_AVATAR_MAX_UPLOAD_BYTES = 2 * 1024 * 1024;
export const BotUploadAvatarImageInput = Schema.Struct({
  botId: Schema.optionalKey(BotId),
  mimeType: Schema.Literals(["image/png", "image/webp", "image/jpeg"]),
  base64: Schema.String.check(Schema.isMaxLength(4 * Math.ceil(BOT_AVATAR_MAX_UPLOAD_BYTES / 3))),
});
export const BotAvatarCreativeInput = Schema.Struct({
  prompt: TrimmedNonEmptyString.check(Schema.isMaxLength(2048)),
  motif: Schema.optionalKey(Schema.Literals(["geometric", "robot", "mascot", "emblem"])),
  palette: Schema.optionalKey(ProjectIconColor),
  source: Schema.optionalKey(BotImageGenMode),
});
export const BotGenerateAvatarCandidatesInput = Schema.Struct({
  ...BotAvatarCreativeInput.fields,
  source: BotImageGenMode,
  botId: Schema.optionalKey(BotId),
  chatId: Schema.optionalKey(BotChatId),
  requestId: Schema.optionalKey(BotClientRequestId),
  expectedHarnessId: Schema.optionalKey(BotImageGenHarnessSelection.fields.providerInstanceId),
  expectedModel: Schema.optionalKey(BotImageGenHarnessSelection.fields.model),
});
export const BotTestImageGenConfigInput = Schema.Struct({
  requestId: Schema.optionalKey(BotClientRequestId),
});
export type BotTestImageGenConfigInput = typeof BotTestImageGenConfigInput.Type;
export const BotCancelAvatarGenerationInput = Schema.Struct({ requestId: BotClientRequestId });
export type BotCancelAvatarGenerationInput = typeof BotCancelAvatarGenerationInput.Type;
const BotAvatarCandidates = Schema.Array(
  Schema.Struct({
    candidateId: BotAvatarCandidateId,
    assetId: BotAvatarAssetId,
    label: TrimmedNonEmptyString,
  }),
);
export const BotAvatarProposal = Schema.Struct({
  proposalId: BotAvatarProposalId,
  botId: Schema.NullOr(BotId),
  chatId: Schema.optionalKey(BotChatId),
  sourceKind: BotImageGenMode,
  sourceLabel: TrimmedNonEmptyString,
  prompt: BotAvatarCreativeInput.fields.prompt,
  previousAvatar: Schema.optionalKey(BotAvatar),
  candidates: BotAvatarCandidates,
  status: Schema.Literals(["pending", "applied", "undone", "discarded", "expired"]),
  appliedCandidateId: Schema.optionalKey(BotAvatarCandidateId),
  appliedAt: Schema.optionalKey(IsoDateTime),
  authVersion: Schema.optionalKey(NonNegativeInt),
  expiresAt: IsoDateTime,
  createdAt: IsoDateTime,
});
export const BotListAvatarProposalsInput = Schema.Struct({
  botId: Schema.optionalKey(Schema.NullOr(BotId)),
});
export const BotListAvatarProposalsResult = Schema.Struct({
  proposals: Schema.Array(BotAvatarProposal),
  undoableProposalId: Schema.NullOr(BotAvatarProposalId),
});
export const BotDiscardAvatarProposalInput = Schema.Struct({
  proposalId: BotAvatarProposalId,
  botId: Schema.NullOr(BotId),
});
export const BotApplyAvatarProposalInput = Schema.Struct({
  proposalId: BotAvatarProposalId,
  botId: BotId,
  candidateId: BotAvatarCandidateId,
  expectedAuthVersion: NonNegativeInt,
  expectedUpdatedAt: IsoDateTime,
});
export const BotUndoAvatarChangeInput = Schema.Struct({
  botId: BotId,
  proposalId: BotAvatarProposalId,
});

export const BotProposeCreateInput = Schema.Struct({
  rolePresetId: Schema.optionalKey(BotRolePresetId),
  rolePresetName: Schema.optionalKey(BotName),
  name: BotName,
  role: Schema.optionalKey(BotRole),
  avatar: Schema.optionalKey(BotAvatar),
  avatarPrompt: Schema.optionalKey(BotAvatarCreativeInput.fields.prompt),
  workspaceMode: Schema.optionalKey(BotWorkspaceMode),
  projectId: Schema.optionalKey(ProjectId),
  authorizedProjectIds: Schema.optionalKey(Schema.Array(ProjectId)),
  defaultModelSelection: Schema.optionalKey(BotModelSelection),
  soul: Schema.optionalKey(BotMemoryContent),
  enabledSkills: Schema.optionalKey(ToolIds),
  enabledMcpServers: Schema.optionalKey(ToolIds),
  permissionCeiling: Schema.optionalKey(BotPermissionCeiling),
});
export const BotCreateProposal = Schema.Struct({
  proposalId: BotCreateProposalId,
  sourceThreadId: ThreadId,
  status: Schema.Literals(["pending", "confirmed", "cancelled", "expired"]),
  createdBotId: Schema.optionalKey(BotId),
  rolePresetId: Schema.optionalKey(BotRolePresetId),
  rolePresetName: Schema.optionalKey(BotName),
  name: BotName,
  role: BotRole,
  avatar: BotAvatar,
  avatarProposalId: Schema.optionalKey(BotAvatarProposalId),
  avatarCandidateId: Schema.optionalKey(BotAvatarCandidateId),
  avatarCandidates: Schema.optionalKey(BotAvatarCandidates),
  workspaceMode: BotWorkspaceMode,
  projectId: Schema.optionalKey(ProjectId),
  authorizedProjectIds: Schema.optionalKey(Schema.Array(ProjectId)),
  defaultModelSelection: BotModelSelection,
  soul: BotMemoryContent,
  enabledSkills: ToolIds,
  enabledMcpServers: ToolIds,
  permissionCeiling: BotPermissionCeiling,
  requiresElevatedConfirmation: Schema.Boolean,
  expiresAt: IsoDateTime,
  createdAt: IsoDateTime,
});
export const BotListCreateProposalsInput = Schema.Struct({
  sourceThreadId: Schema.optionalKey(ThreadId),
});
export const BotCreateProposalIdInput = Schema.Struct({ proposalId: BotCreateProposalId });
export const BotConfirmCreateProposalInput = Schema.Struct({
  ...BotCreateProposalIdInput.fields,
  name: Schema.optionalKey(BotName),
  role: Schema.optionalKey(BotRole),
  avatar: Schema.optionalKey(BotAvatar),
  avatarProposalId: Schema.optionalKey(BotAvatarProposalId),
  avatarCandidateId: Schema.optionalKey(BotAvatarCandidateId),
  workspaceMode: Schema.optionalKey(BotWorkspaceMode),
  projectId: Schema.optionalKey(ProjectId),
  authorizedProjectIds: Schema.optionalKey(Schema.Array(ProjectId)),
  defaultModelSelection: Schema.optionalKey(BotModelSelection),
  soul: Schema.optionalKey(BotMemoryContent),
  enabledSkills: Schema.optionalKey(ToolIds),
  enabledMcpServers: Schema.optionalKey(ToolIds),
  permissionCeiling: Schema.optionalKey(BotPermissionCeiling),
  confirmElevatedPermissions: Schema.optionalKey(Schema.Boolean),
});

export type BotRolePreset = typeof BotRolePreset.Type;
export type BotUpsertRolePresetInput = typeof BotUpsertRolePresetInput.Type;
export type BotRolePresetIdInput = typeof BotRolePresetIdInput.Type;
export type BotDuplicateRolePresetInput = typeof BotDuplicateRolePresetInput.Type;
export type BotImageGenConfig = typeof BotImageGenConfig.Type;
export type BotImageGenConfigView = typeof BotImageGenConfigView.Type;
export type BotSaveImageGenConfigInput = typeof BotSaveImageGenConfigInput.Type;
export type BotAvatarCapabilities = typeof BotAvatarCapabilities.Type;
export type BotUploadAvatarImageInput = typeof BotUploadAvatarImageInput.Type;
export type BotAvatarCreativeInput = typeof BotAvatarCreativeInput.Type;
export type BotGenerateAvatarCandidatesInput = typeof BotGenerateAvatarCandidatesInput.Type;
export type BotAvatarProposal = typeof BotAvatarProposal.Type;
export type BotListAvatarProposalsInput = typeof BotListAvatarProposalsInput.Type;
export type BotListAvatarProposalsResult = typeof BotListAvatarProposalsResult.Type;
export type BotDiscardAvatarProposalInput = typeof BotDiscardAvatarProposalInput.Type;
export type BotApplyAvatarProposalInput = typeof BotApplyAvatarProposalInput.Type;
export type BotUndoAvatarChangeInput = typeof BotUndoAvatarChangeInput.Type;
export type BotProposeCreateInput = typeof BotProposeCreateInput.Type;
export type BotCreateProposal = typeof BotCreateProposal.Type;
export type BotListCreateProposalsInput = typeof BotListCreateProposalsInput.Type;
export type BotCreateProposalIdInput = typeof BotCreateProposalIdInput.Type;
export type BotConfirmCreateProposalInput = typeof BotConfirmCreateProposalInput.Type;

export const Y3_BOTS_WS_METHODS = {
  subscribeIndex: "y3Bots.subscribeIndex",
  list: "y3Bots.list",
  get: "y3Bots.get",
  checkMcpCompatibility: "y3Bots.checkMcpCompatibility",
  retryMcpRuntime: "y3Bots.retryMcpRuntime",
  checkSkillCompatibility: "y3Bots.checkSkillCompatibility",
  create: "y3Bots.create",
  getCreateReceipt: "y3Bots.getCreateReceipt",
  update: "y3Bots.update",
  grantHostAccess: "y3Bots.grantHostAccess",
  confirmJobHostAccess: "y3Bots.confirmJobHostAccess",
  denyJobHostAccess: "y3Bots.denyJobHostAccess",
  revokeJobHostAccess: "y3Bots.revokeJobHostAccess",
  revokeHostAccess: "y3Bots.revokeHostAccess",
  pause: "y3Bots.pause",
  resume: "y3Bots.resume",
  archive: "y3Bots.archive",
  restore: "y3Bots.restore",
  delete: "y3Bots.delete",
  getDeletionReport: "y3Bots.getDeletionReport",
  listDeletionReports: "y3Bots.listDeletionReports",
  authorizeProject: "y3Bots.authorizeProject",
  revokeProjectAuthorization: "y3Bots.revokeProjectAuthorization",
  previewThreadAssignment: "y3Bots.previewThreadAssignment",
  listEligibleBotsForProject: "y3Bots.listEligibleBotsForProject",
  assignThread: "y3Bots.assignThread",
  unassignThread: "y3Bots.unassignThread",
  transferThread: "y3Bots.transferThread",
  createChat: "y3Bots.createChat",
  renameChat: "y3Bots.renameChat",
  previewDeleteChat: "y3Bots.previewDeleteChat",
  deleteChat: "y3Bots.deleteChat",
  getChatDeletionReport: "y3Bots.getChatDeletionReport",
  archiveChat: "y3Bots.archiveChat",
  pauseJob: "y3Bots.pauseJob",
  resumeJob: "y3Bots.resumeJob",
  cancelJob: "y3Bots.cancelJob",
  reopenJob: "y3Bots.reopenJob",
  restoreChat: "y3Bots.restoreChat",
  markChatRead: "y3Bots.markChatRead",
  migrateChatRuntime: "y3Bots.migrateChatRuntime",
  sendChatMessage: "y3Bots.sendChatMessage",
  grantThreadReferenceDelivery: "y3Bots.grantThreadReferenceDelivery",
  revokeThreadReference: "y3Bots.revokeThreadReference",
  recordAcceptanceVerdict: "y3Bots.recordAcceptanceVerdict",
  setChatInteractionMode: "y3Bots.setChatInteractionMode",
  listTasks: "y3Bots.listTasks",
  listMemoryFiles: "y3Bots.listMemoryFiles",
  readMemoryFile: "y3Bots.readMemoryFile",
  writeMemoryFile: "y3Bots.writeMemoryFile",
  createMemoryTopic: "y3Bots.createMemoryTopic",
  listMemoryRevisions: "y3Bots.listMemoryRevisions",
  getMemoryRevision: "y3Bots.getMemoryRevision",
  rollbackMemoryFile: "y3Bots.rollbackMemoryFile",
  upsertAutomation: "y3Bots.upsertAutomation",
  deleteAutomation: "y3Bots.deleteAutomation",
  setAutomationEnabled: "y3Bots.setAutomationEnabled",
  runAutomationNow: "y3Bots.runAutomationNow",
  listRuns: "y3Bots.listRuns",
  stopRun: "y3Bots.stopRun",
  delegateWorker: "y3Bots.delegateWorker",
  stopWorker: "y3Bots.stopWorker",
  listRolePresets: "y3Bots.listRolePresets",
  upsertRolePreset: "y3Bots.upsertRolePreset",
  duplicateRolePreset: "y3Bots.duplicateRolePreset",
  deleteRolePreset: "y3Bots.deleteRolePreset",
  getAvatarCapabilities: "y3Bots.getAvatarCapabilities",
  saveImageGenConfig: "y3Bots.saveImageGenConfig",
  testImageGenConfig: "y3Bots.testImageGenConfig",
  uploadAvatarImage: "y3Bots.uploadAvatarImage",
  generateAvatarCandidates: "y3Bots.generateAvatarCandidates",
  cancelAvatarGeneration: "y3Bots.cancelAvatarGeneration",
  listAvatarProposals: "y3Bots.listAvatarProposals",
  applyAvatarProposal: "y3Bots.applyAvatarProposal",
  discardAvatarProposal: "y3Bots.discardAvatarProposal",
  undoAvatarChange: "y3Bots.undoAvatarChange",
  listCreateProposals: "y3Bots.listCreateProposals",
  confirmCreateProposal: "y3Bots.confirmCreateProposal",
  cancelCreateProposal: "y3Bots.cancelCreateProposal",
} as const;

const methods = Y3_BOTS_WS_METHODS;
const botRpc = <
  const Tag extends (typeof methods)[keyof typeof methods],
  P extends Schema.Top,
  S extends Schema.Top,
>(
  tag: Tag,
  payload: P,
  success: S,
) => Rpc.make(tag, { payload, success, error: Y3BotsError });

export const Y3BotsRpcGroup = RpcGroup.make(
  Rpc.make(methods.subscribeIndex, {
    payload: EmptyInput,
    success: BotIndexEvent,
    error: Y3BotsError,
    stream: true,
  }),
  botRpc(methods.list, EmptyInput, BotListResult),
  botRpc(methods.get, BotIdInput, BotDetail),
  botRpc(methods.create, BotCreateInput, BotDetail),
  botRpc(methods.checkMcpCompatibility, BotCheckMcpCompatibilityInput, BotMcpCompatibilityReport),
  botRpc(
    methods.checkSkillCompatibility,
    BotCheckSkillCompatibilityInput,
    BotSkillCompatibilityReport,
  ),
  botRpc(methods.getCreateReceipt, BotGetCreateReceiptInput, BotCreateReceipt),
  botRpc(methods.update, BotUpdateInput, BotUpdateResult),
  botRpc(methods.grantHostAccess, BotGrantHostAccessInput, BotRecord),
  botRpc(methods.confirmJobHostAccess, BotConfirmJobHostAccessInput, BotJobHostGrantSummary),
  botRpc(methods.denyJobHostAccess, BotDenyJobHostAccessInput, BotJobHostGrantSummary),
  botRpc(
    methods.revokeJobHostAccess,
    BotRevokeJobHostAccessInput,
    Schema.NullOr(BotJobHostGrantSummary),
  ),
  botRpc(methods.revokeHostAccess, BotRevokeHostAccessInput, BotRecord),
  botRpc(methods.pause, BotIdInput, BotRecord),
  botRpc(methods.resume, BotIdInput, BotRecord),
  botRpc(methods.archive, BotIdInput, BotRecord),
  botRpc(methods.restore, BotIdInput, BotRecord),
  botRpc(methods.delete, BotDeleteInput, BotDeleteResult),
  botRpc(methods.getDeletionReport, BotGetDeletionReportInput, BotDeletionReport),
  botRpc(methods.listDeletionReports, BotListDeletionReportsInput, Schema.Array(BotDeletionReport)),
  botRpc(methods.authorizeProject, BotAuthorizeProjectInput, BotProjectAuthorization),
  botRpc(methods.revokeProjectAuthorization, BotProjectAuthorizationInput, BotProjectAuthorization),
  botRpc(
    methods.previewThreadAssignment,
    BotListEligibleBotsInput,
    BotPreviewThreadAssignmentResult,
  ),
  botRpc(methods.listEligibleBotsForProject, BotListEligibleBotsInput, BotListEligibleBotsResult),
  botRpc(methods.assignThread, BotAssignThreadInput, BotThreadAuthority),
  botRpc(methods.unassignThread, BotUnassignThreadInput, BotThreadAuthority),
  botRpc(methods.transferThread, BotTransferThreadInput, BotThreadAuthority),
  botRpc(methods.createChat, BotCreateChatInput, BotChat),
  botRpc(methods.renameChat, BotRenameChatInput, BotChat),
  botRpc(methods.previewDeleteChat, BotChatIdInput, BotChatDeletePreview),
  botRpc(methods.deleteChat, BotDeleteChatInput, BotChatDeletionReport),
  botRpc(
    methods.getChatDeletionReport,
    BotGetChatDeletionReportInput,
    Schema.NullOr(BotChatDeletionReport),
  ),
  botRpc(methods.archiveChat, BotChatIdInput, BotChat),
  botRpc(methods.pauseJob, BotJobControlInput, BotJobSessionSummary),
  botRpc(methods.resumeJob, BotResumeJobInput, BotJobSessionSummary),
  botRpc(methods.cancelJob, BotJobControlInput, BotJobSessionSummary),
  botRpc(methods.reopenJob, BotJobControlInput, BotJobSessionSummary),
  botRpc(methods.restoreChat, BotChatIdInput, BotChat),
  botRpc(methods.markChatRead, BotMarkChatReadInput, Schema.Void),
  botRpc(methods.migrateChatRuntime, BotMigrateChatRuntimeInput, BotChat),
  botRpc(methods.retryMcpRuntime, BotRetryMcpRuntimeInput, Schema.Void),
  botRpc(methods.sendChatMessage, BotSendChatMessageInput, BotRunSummary),
  botRpc(methods.grantThreadReferenceDelivery, BotThreadReferenceInput, BotThreadReferenceGrant),
  botRpc(methods.revokeThreadReference, BotThreadReferenceInput, BotThreadReferenceGrant),
  botRpc(methods.recordAcceptanceVerdict, BotRecordAcceptanceVerdictInput, BotAcceptanceDelivery),
  botRpc(methods.setChatInteractionMode, BotSetChatInteractionModeInput, Schema.Void),
  botRpc(methods.listTasks, BotListTasksInput, BotListTasksResult),
  botRpc(methods.listMemoryFiles, BotIdInput, BotListMemoryFilesResult),
  botRpc(methods.readMemoryFile, BotMemoryFileInput, BotReadMemoryFileResult),
  botRpc(methods.writeMemoryFile, BotWriteMemoryFileInput, BotMemoryMutationResult),
  botRpc(methods.createMemoryTopic, BotCreateMemoryTopicInput, BotMemoryMutationResult),
  botRpc(methods.listMemoryRevisions, BotListMemoryRevisionsInput, BotListMemoryRevisionsResult),
  botRpc(methods.getMemoryRevision, BotGetMemoryRevisionInput, BotMemoryRevision),
  botRpc(methods.rollbackMemoryFile, BotRollbackMemoryFileInput, BotMemoryMutationResult),
  botRpc(methods.upsertAutomation, BotUpsertAutomationInput, BotAutomation),
  botRpc(methods.deleteAutomation, BotAutomationIdInput, BotAutomationIdInput),
  botRpc(methods.setAutomationEnabled, BotSetAutomationEnabledInput, BotAutomation),
  botRpc(methods.runAutomationNow, BotRunAutomationNowInput, BotRunSummary),
  botRpc(methods.listRuns, BotListRunsInput, BotListRunsResult),
  botRpc(methods.stopRun, BotRunIdInput, BotRunSummary),
  botRpc(methods.delegateWorker, BotDelegateWorkerInput, BotWorker),
  botRpc(methods.stopWorker, BotWorkerIdInput, BotWorker),
  botRpc(methods.listRolePresets, EmptyInput, Schema.Array(BotRolePreset)),
  botRpc(methods.upsertRolePreset, BotUpsertRolePresetInput, BotRolePreset),
  botRpc(methods.duplicateRolePreset, BotDuplicateRolePresetInput, BotRolePreset),
  botRpc(methods.deleteRolePreset, BotRolePresetIdInput, Schema.Void),
  botRpc(methods.getAvatarCapabilities, EmptyInput, BotAvatarCapabilities),
  botRpc(methods.saveImageGenConfig, BotSaveImageGenConfigInput, BotImageGenConfigView),
  botRpc(methods.testImageGenConfig, BotTestImageGenConfigInput, Schema.Void),
  botRpc(
    methods.uploadAvatarImage,
    BotUploadAvatarImageInput,
    Schema.Struct({ assetId: BotAvatarAssetId }),
  ),
  botRpc(methods.generateAvatarCandidates, BotGenerateAvatarCandidatesInput, BotAvatarProposal),
  botRpc(methods.cancelAvatarGeneration, BotCancelAvatarGenerationInput, Schema.Void),
  botRpc(methods.listAvatarProposals, BotListAvatarProposalsInput, BotListAvatarProposalsResult),
  botRpc(methods.applyAvatarProposal, BotApplyAvatarProposalInput, BotRecord),
  botRpc(methods.discardAvatarProposal, BotDiscardAvatarProposalInput, BotAvatarProposal),
  botRpc(methods.undoAvatarChange, BotUndoAvatarChangeInput, BotRecord),
  botRpc(methods.listCreateProposals, BotListCreateProposalsInput, Schema.Array(BotCreateProposal)),
  botRpc(methods.confirmCreateProposal, BotConfirmCreateProposalInput, BotDetail),
  botRpc(methods.cancelCreateProposal, BotCreateProposalIdInput, BotCreateProposal),
);
