import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";

import {
  CommandId,
  EnvironmentId,
  IsoDateTime,
  MessageId,
  NodeId,
  NonNegativeInt,
  PositiveInt,
  ProjectId,
  RuntimeRequestId,
  ThreadId,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";
import { ProviderOptionSelections } from "./model.ts";
import { ProviderInstanceId } from "./providerInstance.ts";
import { RuntimeMode } from "./providerPolicy.ts";
import { MIN_SCHEDULED_TASK_INTERVAL_MS, ScheduledTaskUpsertSchedule } from "./scheduledTask.ts";

const botIdBrand = <Brand extends string>(brand: Parameters<typeof Schema.brand<Brand>>[0]) =>
  TrimmedNonEmptyString.pipe(Schema.brand<Brand>(brand));

export const BotId = botIdBrand("BotId");
export type BotId = typeof BotId.Type;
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
export const BotAvatar = Schema.Struct({
  kind: Schema.Literals(["icon", "emoji", "color"]),
  value: TrimmedNonEmptyString.check(Schema.isMaxLength(64)),
  color: Schema.optionalKey(TrimmedNonEmptyString.check(Schema.isMaxLength(64))),
});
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

export const BotRecord = Schema.Struct({
  id: BotId,
  ...BotIdentityFields,
  status: BotStatus,
  hostEnvironmentId: EnvironmentId,
  workspaceMode: BotWorkspaceMode,
  projectId: Schema.optionalKey(ProjectId),
  backingProjectId: Schema.optionalKey(ProjectId),
  homeChatId: BotChatId,
  authVersion: NonNegativeInt,
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
});
export type BotRecord = typeof BotRecord.Type;

export const BotRunState = Schema.Literals([
  "idle",
  "running",
  "waiting",
  "needs_you",
  "paused",
  "offline",
  "error",
]);
export type BotRunState = typeof BotRunState.Type;
export const BotSummary = Schema.Struct({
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
  id: BotChatId,
  botId: BotId,
  kind: Schema.Literals(["home", "job"]),
  title: BotTitle,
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
  chatId: BotChatId,
  targetThreadId: ThreadId,
  triggerKind: BotTriggerKind,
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
export const BotDetail = Schema.Struct({
  bot: BotRecord,
  chats: Schema.Array(BotChat),
  workers: Schema.Array(BotWorker),
  items: Schema.Array(BotTaskItem),
  memoryFiles: Schema.Array(BotMemoryFile),
  automations: Schema.Array(BotAutomation),
});
export type BotDetail = typeof BotDetail.Type;

export const BotIndexSnapshot = Schema.Struct({
  type: Schema.Literal("snapshot"),
  revision: NonNegativeInt,
  bots: Schema.Array(BotSummary),
});
export type BotIndexSnapshot = typeof BotIndexSnapshot.Type;
export const BotIndexDelta = Schema.Struct({
  type: Schema.Literal("delta"),
  fromRevision: NonNegativeInt,
  revision: NonNegativeInt,
  upserted: Schema.Array(BotSummary),
  removed: Schema.Array(BotId),
});
export type BotIndexDelta = typeof BotIndexDelta.Type;
export const BotIndexEvent = Schema.Union([BotIndexSnapshot, BotIndexDelta]);
export type BotIndexEvent = typeof BotIndexEvent.Type;

export class Y3BotsError extends Schema.TaggedError<Y3BotsError>()("Y3BotsError", {
  code: Schema.Literals([
    "disabled",
    "not_found",
    "invalid_input",
    "forbidden",
    "invalid_transition",
    "confirmation_mismatch",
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
export const BotChatIdInput = Schema.Struct({ botId: BotId, chatId: BotChatId });
const PageFields = {
  cursor: Schema.optionalKey(TrimmedNonEmptyString.check(Schema.isMaxLength(512))),
  limit: Schema.optionalKey(PositiveInt.check(Schema.isLessThanOrEqualTo(100))),
};
const page = <S extends Schema.Top>(item: S) =>
  Schema.Struct({ items: Schema.Array(item), nextCursor: Schema.NullOr(TrimmedNonEmptyString) });
export const BotListResult = Schema.Struct({
  revision: NonNegativeInt,
  bots: Schema.Array(BotSummary),
});
const BotCreateFields = {
  ...BotIdentityFields,
  role: Schema.optionalKey(BotRole),
  permissionCeiling: Schema.optionalKey(BotPermissionCeiling),
  enabledSkills: Schema.optionalKey(ToolIds),
  enabledMcpServers: Schema.optionalKey(ToolIds),
  hostEnvironmentId: EnvironmentId,
  soul: Schema.optionalKey(BotMemoryContent),
};
export const BotCreateInput = Schema.Union([
  Schema.Struct({ ...BotCreateFields, workspaceMode: Schema.Literal("isolated") }),
  Schema.Struct({
    ...BotCreateFields,
    workspaceMode: Schema.Literal("project"),
    projectId: ProjectId,
  }),
]);
export const BotUpdateInput = Schema.Struct({
  botId: BotId,
  expectedAuthVersion: Schema.optionalKey(Schema.Int),
  expectedUpdatedAt: Schema.optionalKey(IsoDateTime),
  name: Schema.optionalKey(BotName),
  avatar: Schema.optionalKey(BotAvatar),
  role: Schema.optionalKey(BotRole),
  defaultModelSelection: Schema.optionalKey(BotModelSelection),
  permissionCeiling: Schema.optionalKey(BotPermissionCeiling),
  enabledSkills: Schema.optionalKey(ToolIds),
  enabledMcpServers: Schema.optionalKey(ToolIds),
});
export const BotDeleteInput = Schema.Struct({
  botId: BotId,
  confirmName: Schema.NonEmptyString.check(Schema.isMaxLength(100)),
});
export const BotCreateChatInput = Schema.Struct({
  ...BotIdInput.fields,
  title: BotTitle,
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
  permissionCeiling: Schema.optionalKey(BotPermissionCeiling),
});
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

export const Y3_BOTS_WS_METHODS = {
  subscribeIndex: "y3Bots.subscribeIndex",
  list: "y3Bots.list",
  get: "y3Bots.get",
  create: "y3Bots.create",
  update: "y3Bots.update",
  pause: "y3Bots.pause",
  resume: "y3Bots.resume",
  archive: "y3Bots.archive",
  restore: "y3Bots.restore",
  delete: "y3Bots.delete",
  createChat: "y3Bots.createChat",
  archiveChat: "y3Bots.archiveChat",
  restoreChat: "y3Bots.restoreChat",
  markChatRead: "y3Bots.markChatRead",
  migrateChatRuntime: "y3Bots.migrateChatRuntime",
  sendChatMessage: "y3Bots.sendChatMessage",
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
  botRpc(methods.update, BotUpdateInput, BotRecord),
  botRpc(methods.pause, BotIdInput, BotRecord),
  botRpc(methods.resume, BotIdInput, BotRecord),
  botRpc(methods.archive, BotIdInput, BotRecord),
  botRpc(methods.restore, BotIdInput, BotRecord),
  botRpc(methods.delete, BotDeleteInput, BotIdInput),
  botRpc(methods.createChat, BotCreateChatInput, BotChat),
  botRpc(methods.archiveChat, BotChatIdInput, BotChat),
  botRpc(methods.restoreChat, BotChatIdInput, BotChat),
  botRpc(methods.markChatRead, BotMarkChatReadInput, Schema.Void),
  botRpc(methods.migrateChatRuntime, BotMigrateChatRuntimeInput, BotChat),
  botRpc(methods.sendChatMessage, BotSendChatMessageInput, BotRunSummary),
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
);
