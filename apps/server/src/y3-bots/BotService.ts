import {
  BOT_BACKING_PROJECT_PREFIX,
  BotAcceptanceDeliveryId,
  type BotEffectivePermissions,
  type BotJobControlInput,
  type BotJobControlState,
  type BotJobSessionSummary,
  type BotJobTaskStatus,
  type BotResumeJobInput,
  BotChatId,
  type BotAcceptanceDelivery,
  type BotAcceptancePayload,
  type BotRecordAcceptanceVerdictInput,
  type BotSetChatInteractionModeInput,
  type BotThreadReferenceId,
  type BotThreadReferenceInput,
  BotOccurrenceId,
  BotCreateProposalId,
  type BotCreateProposal,
  type BotProposeCreateInput,
  type BotAvatarCreativeInput,
  type BotAvatarProposal,
  type BotConfirmCreateProposalInput,
  type BotCreateProposalIdInput,
  type BotListCreateProposalsInput,
  type BotAvatar,
  type BotAuthorizeProjectInput,
  type BotProjectAuthorization,
  type BotProjectAuthorizationInput,
  BotRunId,
  Y3BotsError,
  type BotAutomationIdInput,
  type BotDelegateWorkerInput,
  type BotWorkerIdInput,
  type BotListTasksInput,
  type BotMigrateChatRuntimeInput,
  type BotMcpRuntimeServerStatus,
  type BotRetryMcpRuntimeInput,
  type BotModelSelection,
  type BotModelSyncReport,
  type BotPendingTask,
  type BotRunAutomationNowInput,
  type BotRunIdInput,
  type BotSendChatMessageInput,
  type BotSetAutomationEnabledInput,
  type BotTaskItem,
  type BotUpsertAutomationInput,
  type BotEffectiveAccessScope,
  type BotChat,
  type BotCheckSkillCompatibilityInput,
  type BotChatIdInput,
  type BotRenameChatInput,
  type BotChatDeletePreview,
  type BotChatDeletionReport,
  type BotDeleteChatInput,
  type BotGetChatDeletionReportInput,
  type BotClientRequestId,
  type BotCreateInput,
  type BotCreateReceipt,
  type BotCreateMemoryTopicInput,
  type BotGetCreateReceiptInput,
  type BotDeleteInput,
  type BotDeletionReport,
  type BotGetMemoryRevisionInput,
  type BotIdInput,
  type BotIndexDelta,
  type BotIndexEvent,
  type BotListMemoryRevisionsInput,
  type BotMarkChatReadInput,
  type BotMemoryFileInput,
  type BotRecord,
  type BotGrantHostAccessInput,
  type BotConfirmJobHostAccessInput,
  type BotDenyJobHostAccessInput,
  type BotRevokeJobHostAccessInput,
  BotRequestJobHostAccessInput,
  type BotRevokeHostAccessInput,
  type BotRollbackMemoryFileInput,
  type BotStatus,
  type BotSummary,
  type BotUpdateInput,
  type BotWriteMemoryFileInput,
  type BotCreateChatInput,
} from "@t3tools/contracts/y3Bots";
import { BotId } from "@t3tools/contracts/botIds";
import {
  type AuthSessionId,
  type ProjectId,
  CommandId,
  MessageId,
  ThreadId,
  type RunId,
} from "@t3tools/contracts/baseSchemas";
import { OrchestrationV2ConversationMessageJson } from "@t3tools/contracts/orchestrationV2";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { RuntimeMode } from "@t3tools/contracts/providerPolicy";
import { modelSelectionsEqual } from "@t3tools/shared/model";
import { stableStringify } from "@t3tools/shared/relaySigning";
import { truncate } from "@t3tools/shared/String";
import { narrowerBotCeiling } from "@t3tools/y3-bots/permissions";
import { validateBotMemoryContent } from "@t3tools/y3-bots/memory";
import { botTaskBucket } from "@t3tools/y3-bots/sidebar";
import * as Context from "effect/Context";
import * as IdAllocator from "@t3tools/provider-core/server/IdAllocator";
import * as McpProviderSessions from "@t3tools/provider-core/server/McpProviderSessions";
import * as Cache from "effect/Cache";
import * as Cause from "effect/Cause";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Ref from "effect/Ref";
import * as Semaphore from "effect/Semaphore";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Hex from "effect/encoding/Hex";
import * as ServerConfig from "../config.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as McpGateway from "../mcp/McpGateway.ts";
import * as McpSessionRegistry from "../mcp/McpSessionRegistry.ts";
import type { BotCheckMcpCompatibilityInput } from "@t3tools/contracts/y3Bots";
import { botMcpCompatibilityError } from "./BotMcpCompatibility.ts";
import { isInteractiveLocalMcpThread, type McpThreadCaller } from "../mcp/McpInvocationContext.ts";
import * as BotJobStore from "./BotJobStore.ts";
import * as BotJobHostGrants from "./BotJobHostGrants.ts";
import * as BotChatDeletionStore from "./BotChatDeletionStore.ts";
import * as EffectOutbox from "../orchestration-v2/EffectOutbox.ts";
import * as EventSink from "../orchestration-v2/EventSink.ts";
import { planThreadDeletion } from "../orchestration-v2/ThreadDeletion.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ProviderSessionManager from "../orchestration-v2/ProviderSessionManager.ts";
import * as OrchestrationEventStore from "../persistence/OrchestrationEventStore.ts";
import * as TerminalManager from "../terminal/Manager.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import { makeRunStore } from "./BotRunStore.ts";
import { resolveNativeBotRun } from "./BotRunAttribution.ts";
import * as RolesAndAvatars from "./BotRolesAndAvatars.ts";
import * as Option from "effect/Option";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as Scheduler from "../scheduling/Scheduler.ts";
import { forkParked } from "../serverActivation.ts";
import { makeWorkerStore, type StoredBotWorker } from "./BotWorkerStore.ts";
import * as BotAutomations from "./BotAutomations.ts";
import * as BotAssignedThreads from "./BotAssignedThreads.ts";
import * as BotDeletionReclaimer from "./BotDeletionReclaimer.ts";
import {
  BotDispatch,
  BotExecutionBridge,
  BotHomeModelSync,
  toModelSelection,
} from "./BotExecutionBridge.ts";
import { BOT_THREAD_PREFIX } from "./BotExecutionBridge.ts";
import * as BotMemory from "./BotMemory.ts";
import * as BotThreadReferences from "./BotThreadReferences.ts";
import { coordinatorError } from "./BotCoordinatorErrors.ts";
import * as BotSessions from "./BotSessions.ts";
import {
  makeSkillAuthorizer,
  type SkillAuthorizationTarget,
  type SkillInspectionOptions,
  verifyBotSkillPin,
} from "./BotSkillAuthorizations.ts";
import * as BotStore from "./BotStore.ts";
import * as BotWorkers from "./BotWorkers.ts";

const isJobHostRequest = Schema.is(BotRequestJobHostAccessInput);
const decodeBotMessage = Schema.decodeEffect(
  Schema.fromJsonString(OrchestrationV2ConversationMessageJson),
);

const isEventSinkWriteError = Schema.is(EventSink.EventSinkWriteError);
const isY3BotsError = Schema.is(Y3BotsError);

const acceptanceReceipt = ({
  deliveryId,
  referenceId,
  targetThreadId,
  targetMessageId,
  targetRunId,
  status,
}: BotAcceptanceDelivery) => ({
  deliveryId,
  referenceId,
  targetThreadId,
  targetMessageId,
  targetRunId,
  status,
});

const fingerprint = Effect.fnUntraced(function* (value: unknown) {
  const digest = yield* Effect.promise(() =>
    crypto.subtle.digest("SHA-256", new TextEncoder().encode(stableStringify(value))),
  );
  return Hex.encode(new Uint8Array(digest));
});

const fingerprintCreateRequest = Effect.fn("BotService.fingerprintCreateRequest")(function* ({
  clientRequestId: _clientRequestId,
  authorizedProjectIds,
  ...input
}: BotCreateInput) {
  const { defaultModelSelection } = input;
  const normalized = stableStringify({
    ...input,
    workspaceMode: input.workspaceMode ?? "isolated",
    ...(authorizedProjectIds?.length
      ? { authorizedProjectIds: [...new Set(authorizedProjectIds)].sort() }
      : {}),
    role: input.role ?? "",
    permissionCeiling: input.permissionCeiling ?? "read-only",
    soul: input.soul ?? "",
    enabledSkills: [...(input.enabledSkills ?? [])].sort(),
    enabledMcpServers: [...(input.enabledMcpServers ?? [])].sort(),
    defaultModelSelection: {
      ...defaultModelSelection,
      // Keep the relative order of duplicate IDs: model option readers use the first match.
      options: [...(defaultModelSelection.options ?? [])].sort((a, b) =>
        a.id < b.id ? -1 : a.id > b.id ? 1 : 0,
      ),
    },
  });
  const digest = yield* Effect.promise(() =>
    crypto.subtle.digest("SHA-256", new TextEncoder().encode(normalized)),
  );
  return Hex.encode(new Uint8Array(digest));
});

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const fileSystem = yield* FileSystem.FileSystem;
  const store = yield* BotStore.BotStore;
  const memory = yield* BotMemory.BotMemory;
  const sessions = yield* BotSessions.BotSessions;
  const workers = yield* BotWorkers.make;
  const workerStore = yield* makeWorkerStore;
  const runStore = yield* makeRunStore;
  const jobs = yield* BotJobStore.make;
  const hostGrants = yield* BotJobHostGrants.make;
  const chatDeletions = yield* BotChatDeletionStore.make;
  const projection = yield* ProjectionStore.ProjectionStoreV2;
  const projects = yield* ProjectService.ProjectService;
  const providers = yield* ProviderRegistry.ProviderRegistry;
  const automation = yield* BotAutomations.make(
    workers.cancelRunWorkers,
    (bot): Effect.Effect<void, Y3BotsError> =>
      needChat({ botId: bot.id, chatId: bot.homeChatId }).pipe(
        Effect.flatMap((home) => prepareHomeAdmission(bot, home, true)),
        Effect.asVoid,
      ),
  );
  const scheduler = yield* Scheduler.Scheduler;
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const outbox = yield* EffectOutbox.EffectOutboxV2;
  const eventSink = yield* EventSink.EventSinkV2;
  const eventStore = yield* OrchestrationEventStore.OrchestrationEventStore;
  const providerSessions = yield* ProviderSessionManager.ProviderSessionManagerV2;
  const mcpSessions = yield* McpProviderSessions.McpProviderSessions;
  const terminals = yield* TerminalManager.TerminalManager;
  const idAllocator = yield* IdAllocator.IdAllocatorV2;
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const bridge = yield* BotExecutionBridge;
  const references = yield* BotThreadReferences.make;
  const inspectSkills = yield* makeSkillAuthorizer;
  const authorizationCommit = bridge.withAuthorizationCommit;
  const gateway = Option.getOrUndefined(yield* Effect.serviceOption(McpGateway.McpGateway));
  const mcpRegistry = Option.getOrUndefined(
    yield* Effect.serviceOption(McpSessionRegistry.McpSessionRegistry),
  );
  type Cleanup = ReturnType<McpGateway.McpGateway["Service"]["revokeBotRoutes"]>;
  class McpCleanup extends Context.Service<McpCleanup, (cleanup: Cleanup) => void>()(
    "t3/y3-bots/BotService/McpCleanup",
  ) {}
  const deferMcp = Effect.fnUntraced(function* (cleanup: Effect.Effect<Cleanup>) {
    const enqueue = yield* McpCleanup;
    enqueue(yield* cleanup);
  }, Effect.uninterruptible);
  const fenceThreadMcp = (threadId: ThreadId) =>
    gateway === undefined ? Effect.void : deferMcp(gateway.fenceThread(threadId));
  const retireJobResponses = Effect.fn("BotService.retireJobResponses")(
    function* (threadId: ThreadId) {
      const worker = yield* workerStore.findByThread(threadId);
      const chat = yield* store.findChatByThread(worker?.originThreadId ?? threadId);
      if (chat?.kind === "job") yield* BotJobStore.retireJobResponses(outbox, threadId);
    },
    Effect.catch((cause) => Effect.logWarning("Could not resolve fenced Job responses", { cause })),
  );
  const fenceThreadCredential = (threadId: ThreadId) =>
    (mcpRegistry?.revokeThread(threadId) ?? Effect.void).pipe(
      Effect.andThen(mcpSessions.clear(threadId)),
      Effect.andThen(fenceThreadMcp(threadId)),
      Effect.andThen(retireJobResponses(threadId)),
    );
  const commitAndFenceMcp = <A, E, R>(
    commit: Effect.Effect<A, E, R>,
    scope: (value: A) =>
      | {
          readonly botId: BotId;
          readonly projectId?: ProjectId;
          readonly threadIds?: readonly ThreadId[];
        }
      | undefined,
  ) =>
    authorizationCommit(
      Effect.gen(function* () {
        const value = yield* commit;
        const target = scope(value);
        for (const threadId of target?.threadIds ?? []) yield* fenceThreadCredential(threadId);
        if (target !== undefined && gateway !== undefined)
          yield* deferMcp(gateway.fenceBotRoutes(target.botId, target.projectId));
        return value;
      }).pipe(Effect.uninterruptible),
    );
  const environment = yield* ServerEnvironment.ServerEnvironmentIdentity;
  const hostEnvironmentId = yield* environment.getEnvironmentId;
  const assignments = yield* BotAssignedThreads.make(hostEnvironmentId);
  const random = yield* SecureRandom.SecureRandom;
  const revision = yield* Ref.make(0);
  const updates = yield* PubSub.sliding<BotIndexDelta>(128);
  const lock = yield* Semaphore.make(1);
  const serialized = lock.withPermits(1);
  const serializedWithMcpCleanup = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    Effect.suspend(() => {
      const pending: Cleanup[] = [];
      return serialized(
        effect.pipe(
          Effect.provideService(McpCleanup, (cleanup) => {
            pending.push(cleanup);
          }),
        ),
      ).pipe(
        Effect.onExit(() =>
          Effect.gen(function* () {
            const results = yield* Effect.forEach(pending, Effect.result, {
              concurrency: "unbounded",
            });
            const failure = results.find((result) => result._tag === "Failure");
            if (failure?._tag === "Failure")
              return yield* new Y3BotsError({
                code: "unavailable",
                detail: failure.failure.message,
              });
          }),
        ),
      );
    });
  const now = DateTime.now.pipe(Effect.map(DateTime.formatIso));

  const needBot = Effect.fn("BotService.needBot")(function* (botId: BotId) {
    const bot = yield* store.find(botId);
    if (!bot) return yield* new Y3BotsError({ code: "not_found", botId });
    return bot;
  });
  const needChat = Effect.fn("BotService.needChat")(function* ({ botId, chatId }: BotChatIdInput) {
    const chat = yield* store.findChat(botId, chatId);
    if (!chat) return yield* new Y3BotsError({ code: "not_found", botId });
    return chat;
  });
  const permissionOwners = Effect.fn("BotService.permissionOwners")(function* (botId: BotId) {
    return [
      ...(yield* store.listChats(botId))
        .filter(({ detachedAt }) => detachedAt === undefined)
        .map((chat) => ({
          chatId: chat.id,
          threadId: chat.threadId,
        })),
      ...(yield* workerStore.list(botId)).map((worker) => ({
        chatId: worker.chatId,
        threadId: worker.workerThreadId,
      })),
    ];
  });
  const invalidateThreadAuthority = Effect.fn("BotService.invalidateThreadAuthority")(function* (
    bot: BotRecord,
    chatId?: BotChatId,
  ) {
    for (const owner of yield* permissionOwners(bot.id)) {
      const { threadId } = owner;
      if (threadId === null || (chatId !== undefined && owner.chatId !== chatId)) continue;
      yield* fenceThreadMcp(threadId);
      yield* Effect.gen(function* () {
        if ((yield* threads.getThreadShell(threadId)) === null) return;
        const { runs } = yield* orchestrator.getThreadRecords(threadId, ["runs"], {
          runStatuses: ["queued"],
        });
        for (const run of runs) {
          const version = yield* store.nativeMessageVersion(
            threadId,
            run.userMessageId,
            owner.chatId,
          );
          if (version === undefined || version === bot.authVersion) continue;
          yield* threads
            .dispatch({
              type: "queued-run.cancel",
              threadId,
              runId: run.id,
              commandId: CommandId.make(`y3-bot-revoke-message:${run.id}`),
            })
            .pipe(
              Effect.catch((cause) =>
                Effect.logDebug("Could not cancel a stale queued Bot message", {
                  threadId,
                  runId: run.id,
                  cause,
                }),
              ),
            );
        }
      }).pipe(
        Effect.catch((cause) =>
          Effect.logWarning("Could not settle stale queued Bot messages", { threadId, cause }),
        ),
      );
    }
  });
  const capabilityInput = (bot: BotRecord) => ({
    model: toModelSelection(bot.defaultModelSelection),
    ceiling: bot.permissionCeiling,
    mcpServers: bot.enabledMcpServers,
  });
  const requireMcpSelection = Effect.fn("BotService.requireMcpSelection")(function* (
    model: ReturnType<typeof toModelSelection>,
    ceiling: BotRecord["permissionCeiling"],
    selectedServers: readonly string[],
    projectIds: readonly ProjectId[],
    allowedServers?: readonly string[],
    checkout?: { readonly projectId: ProjectId; readonly cwd: string },
    hostAccess = false,
  ) {
    if (selectedServers.length === 0) return Effect.void;
    const { issues, isCurrent } = yield* bridge.resolveMcpCompatibility({
      model,
      ceiling,
      selectedServers,
      projectIds,
      hostAccess,
      ...(allowedServers === undefined ? {} : { allowedServers }),
      ...(checkout === undefined ? {} : { checkout }),
    });
    if (issues.length > 0) return yield* botMcpCompatibilityError(issues);
    return Effect.filterOrFail(
      isCurrent,
      (current) => current,
      () =>
        new Y3BotsError({
          code: "conflict",
          detail: "MCP configuration changed before admission.",
        }),
    ).pipe(Effect.asVoid);
  });
  const checkMcpCompatibility = Effect.fn("BotService.checkMcpCompatibility")(function* (
    input: BotCheckMcpCompatibilityInput,
  ) {
    const bot = input.botId === undefined ? undefined : yield* needBot(input.botId);
    const instanceId = input.providerInstanceId ?? bot?.defaultModelSelection.providerInstanceId;
    const model =
      input.model ??
      (instanceId === bot?.defaultModelSelection.providerInstanceId
        ? bot?.defaultModelSelection.model
        : undefined);
    const projectIds =
      input.authorizedProjectIds ??
      (bot === undefined
        ? []
        : (yield* store.projectAuthorizations(bot.id)).map(({ projectId }) => projectId));
    const { report } = yield* bridge.resolveMcpCompatibility({
      ...(instanceId === undefined ? {} : { model: { instanceId, model: model ?? "" } }),
      ceiling: input.permissionCeiling ?? bot?.permissionCeiling ?? "read-only",
      selectedServers: input.selectedServers,
      projectIds,
      includeCatalog: true,
      passive: true,
    });
    return report;
  });
  const latestAssignedMessage = Effect.fn("BotService.latestAssignedMessage")(function* (
    threadId: ThreadId,
    epoch: number,
  ) {
    const [row] = yield* sql<{ payload_json: string }>`SELECT message.payload_json
      FROM orchestration_v2_projection_threads AS thread
      JOIN orchestration_v2_projection_messages AS message ON message.thread_id = thread.thread_id
      JOIN orchestration_v2_projection_runs AS run
        ON run.run_id = message.run_id AND run.thread_id = thread.thread_id
      WHERE thread.thread_id = ${threadId} AND json_extract(thread.payload_json, '$.authorityEpoch') = ${epoch}
        AND run.ordinal >= json_extract(thread.payload_json, '$.authorityProviderBoundary')
        AND message.role IN ('user', 'assistant')
      ORDER BY message.created_at DESC, message.message_id DESC LIMIT 1`;
    return row === undefined ? undefined : yield* decodeBotMessage(row.payload_json);
  });
  // Client revisions include scoped revocations; provider snapshots use only the global policy epoch.
  const publicBot = Effect.fn("BotService.publicBot")(function* (bot: BotRecord, passive = false) {
    const home = yield* store.findChat(bot.id, bot.homeChatId);
    const shell =
      home?.kind === "home"
        ? yield* threads.getThreadShell(home.threadId).pipe(Effect.orElseSucceed(() => null))
        : null;
    const effectiveAccessScope: BotEffectiveAccessScope =
      bot.hostAccessRevoking === true
        ? "revoking"
        : shell?.interactionMode === "plan"
          ? "plan_workspace_readonly"
          : bot.accessScope === "workspace"
            ? "workspace"
            : home?.kind === "home" &&
                shell !== null &&
                bot.permissionCeiling === "full-access" &&
                home.permissionCeiling === "full-access" &&
                shell.runtimeMode === "full-access" &&
                (passive
                  ? (yield* bridge.capability({
                      model: toModelSelection(home.frozenModelSelection),
                      ceiling: "full-access",
                      hostAccess: true,
                      mcpServers: [],
                      passive: true,
                    })) === "supported"
                  : yield* bridge.supportsHostAccess(home.frozenModelSelection.providerInstanceId))
              ? "host"
              : "unsupported";
    return {
      ...bot,
      effectiveAccessScope,
      authVersion: bot.authVersion + (yield* store.projectRevocationVersion(bot.id)),
    };
  });
  const projectAuthorizationFields = Effect.fn("BotService.projectAuthorizationFields")(function* (
    botId: BotId,
  ) {
    const projectAuthorizations = yield* store.projectAuthorizations(botId);
    return {
      projectAuthorizations,
      authorizedProjectIds: projectAuthorizations.map(({ projectId }) => projectId),
    };
  });
  const ensurePrivateHome = Effect.fn("BotService.ensurePrivateHome")(function* (bot: BotRecord) {
    if (bot.backingProjectId !== undefined || bot.workspaceMode !== "project") return bot;
    const { homeModelSyncPending: _pending, ...oldHome } = yield* needChat({
      botId: bot.id,
      chatId: bot.homeChatId,
    });
    const workspace = yield* memory.initialize(bot.id, true);
    const backingProjectId = yield* sessions.resolveProject({
      botId: bot.id,
      name: bot.name,
      workspace,
    });
    const updated = {
      ...bot,
      backingProjectId,
      homeChatId: BotChatId.make(`private-${bot.homeChatId}`),
    };
    const home = yield* sessions.launch({
      bot: updated,
      kind: "home",
      title: "Home",
      existingHome: true,
    });
    yield* store.transaction(
      Effect.gen(function* () {
        yield* store.updateChat({ ...oldHome, kind: "job" });
        yield* store.insertChat(home);
        for (const automation of yield* runStore.listAutomations(bot.id)) {
          if (automation.destination.type === "home")
            yield* runStore.saveAutomation({
              ...automation,
              destination: {
                type: "job_chat",
                jobChatId: oldHome.id,
                ...(oldHome.projectId === undefined ? {} : { projectId: oldHome.projectId }),
              },
            });
        }
        yield* store.update(updated);
      }),
    );
    return updated;
  }, Effect.uninterruptible);
  const publicCapabilityInput = (bot: BotRecord) => ({
    ...capabilityInput(bot),
    hostAccess: bot.effectiveAccessScope === "host",
    ...(bot.accessScope === "host" && bot.effectiveAccessScope === "plan_workspace_readonly"
      ? { ceiling: "read-only" as const }
      : {}),
  });
  const summarize = Effect.fn("BotService.summarize")(function* (bot: BotRecord, passive = false) {
    const record = yield* publicBot(bot, passive);
    const reason = yield* bridge.capability({ ...publicCapabilityInput(record), passive });
    const { shells, requests } = yield* liveTasks(bot.id);
    const runs = yield* automation.list(bot.id, true);
    const running = runs.filter(BotAutomations.isActiveBotRun);
    const liveWorkers = yield* workers.list(bot.id, true);
    const chatMessages = yield* Effect.forEach(
      shells,
      Effect.fnUntraced(function* ({ chat, shell }) {
        if (shell === null) return { chat, visible: undefined };
        const readLatest =
          chat.authorityEpoch === undefined
            ? orchestrator
                .getThreadRecords(chat.threadId, ["messages"], {
                  messageRoles: ["user", "assistant"],
                  recentMessageLimit: 1,
                })
                .pipe(Effect.map(({ messages }) => messages.at(-1)))
            : latestAssignedMessage(chat.threadId, chat.authorityEpoch);
        const latest: Effect.Effect<
          Effect.Success<typeof readLatest>,
          Effect.Error<typeof readLatest>
        > = readLatest;
        const visible = yield* latest.pipe(
          Effect.tapError((cause) =>
            Effect.logWarning("Could not read the latest Bot message", {
              botId: bot.id,
              cause,
            }),
          ),
          Effect.mapError(() => new Y3BotsError({ code: "internal", botId: bot.id })),
        );
        return { chat, visible };
      }),
    );
    const publication = yield* runStore.latestWorkerPublication(bot.id);
    const latestChat = chatMessages
      .flatMap(({ chat, visible }) => {
        const visibleAt =
          visible === undefined || visible === null ? null : DateTime.formatIso(visible.updatedAt);
        if (
          visible != null &&
          visibleAt !== null &&
          (chat.latestActivityAt == null || visibleAt >= chat.latestActivityAt)
        ) {
          return [{ text: visible.text, at: visibleAt }];
        }
        return chat.latestActivityAt == null
          ? []
          : [{ text: chat.latestMessagePreview ?? null, at: chat.latestActivityAt }];
      })
      .sort((left, right) => right.at.localeCompare(left.at))[0];
    const latest =
      publication !== undefined && publication.at >= (latestChat?.at ?? "")
        ? publication
        : latestChat;
    const activeHuman = shells.some(
      ({ shell }) =>
        shell?.activityRunStatus === "starting" || shell?.activityRunStatus === "running",
    );
    return {
      ...record,
      ...(yield* projectAuthorizationFields(bot.id)),
      latestMessagePreview: latest?.text?.slice(0, 512) ?? null,
      latestActivityAt: latest?.at ?? null,
      unreadCount: chatMessages.filter(
        ({ chat, visible }) =>
          visible?.role === "assistant" &&
          (chat.lastReadAt === null || DateTime.formatIso(visible.updatedAt) > chat.lastReadAt),
      ).length,
      needsYouCount: requests.length,
      activeRunCount: running.length,
      runState:
        bot.status !== "active"
          ? "paused"
          : reason === "provider_unauthenticated"
            ? "auth_pending"
            : reason !== "supported"
              ? "error"
              : requests.length > 0
                ? "needs_you"
                : activeHuman ||
                    running.some(({ waitingReason }) => waitingReason === null) ||
                    liveWorkers.some(({ status }) => status === "running")
                  ? "running"
                  : runs.length > 0 || liveWorkers.length > 0
                    ? "waiting"
                    : "idle",
      ...(reason === "supported" ? {} : { capabilityReason: reason }),
      ...(reason === "model_unavailable" || reason === "provider_unavailable"
        ? { modelUnavailableReason: "The selected model is unavailable on this host." }
        : {}),
    } satisfies BotSummary;
  });
  const publishIndexDelta = Effect.fn("BotService.publishIndexDelta")(function* (
    upserted: BotIndexDelta["upserted"],
    removed: BotIndexDelta["removed"],
    metadata?: Pick<
      BotIndexDelta,
      "deletedBackingProjectIds" | "availabilityChanged" | "authorityChanges"
    >,
  ) {
    const fromRevision = yield* Ref.getAndUpdate(revision, (current) => current + 1);
    yield* PubSub.publish(updates, {
      type: "delta",
      fromRevision,
      revision: fromRevision + 1,
      upserted,
      removed,
      ...metadata,
    } satisfies BotIndexDelta);
  });
  const publish = Effect.fn("BotService.publish")(function* (bot: BotRecord, passive = false) {
    const upserted = bot.status === "archived" ? [] : [yield* summarize(bot, passive)];
    yield* publishIndexDelta(upserted, upserted.length === 0 ? [bot.id] : []);
  });
  const validateHomeModel = Effect.fn("BotService.validateHomeModel")(function* (
    bot: BotRecord,
    home: BotStore.StoredBotChat,
    runtimeMode: RuntimeMode,
    modelSelection = toModelSelection(bot.defaultModelSelection),
    interactionMode: "default" | "plan" = "default",
  ) {
    const policy = yield* bridge.permissions({
      bot,
      projectId: home.projectId,
      ceiling: interactionMode === "plan" ? "read-only" : home.permissionCeiling,
      runtimeMode,
    });
    yield* bridge.requireCapability({
      model: modelSelection,
      ceiling: policy.ceiling,
      hostAccess: bot.accessScope === "host" && policy.ceiling === "full-access",
      mcpServers: policy.tools.mcpServers,
      botId: bot.id,
    });
    return policy;
  });
  const verifyHomeModel = Effect.fn("BotService.verifyHomeModel")(function* (
    bot: BotRecord,
    home: BotStore.StoredBotChat,
    runtimeMode: RuntimeMode,
    modelSelection: ReturnType<typeof toModelSelection>,
    worktreePath: string | null,
    interactionMode: "default" | "plan",
  ) {
    yield* bridge.assertChatScope(bot, home);
    const policy = yield* validateHomeModel(
      bot,
      home,
      runtimeMode,
      modelSelection,
      interactionMode,
    );
    const pins =
      policy.tools.skills.length === 0
        ? []
        : (yield* store.skillPins(bot.id)).filter(
            (pin) => pin.projectId === home.projectId && policy.tools.skills.includes(pin.name),
          );
    if (pins.length > 0) {
      const unavailable = () => new Y3BotsError({ code: "unavailable", botId: bot.id });
      const cwd =
        worktreePath ??
        (home.projectId === undefined
          ? undefined
          : Option.getOrUndefined(
              yield* projects.getById(home.projectId).pipe(Effect.mapError(unavailable)),
            )?.workspaceRoot);
      if (cwd === undefined) return yield* unavailable();
      const workspace = yield* fileSystem.realPath(cwd).pipe(Effect.mapError(unavailable));
      for (const pin of pins) {
        if (pin.workspace !== workspace) continue;
        yield* verifyBotSkillPin(pin, pin.path).pipe(
          Effect.mapError(
            (issue) =>
              new Y3BotsError({
                code: "forbidden",
                botId: bot.id,
                skillIssues: [issue],
              }),
          ),
        );
      }
    }
    yield* yield* requireMcpSelection(
      modelSelection,
      policy.ceiling,
      policy.requestedMcpServers,
      home.projectId === undefined ? [] : [home.projectId],
      policy.tools.mcpServers,
      undefined,
      bot.accessScope === "host" && policy.ceiling === "full-access",
    );
  });
  const reconcileHomeModel = Effect.fn("BotService.reconcileHomeModel")(function* (
    bot: BotRecord,
  ): Effect.fn.Return<boolean, Y3BotsError> {
    const home = yield* store.findChat(bot.id, bot.homeChatId);
    if (home?.kind !== "home" || !home.homeModelSyncPending || home.status !== "active")
      return false;
    const internal = (cause: unknown) =>
      Effect.logWarning("Could not sync the Bot Home model", { botId: bot.id, cause }).pipe(
        Effect.andThen(Effect.fail(new Y3BotsError({ code: "internal", botId: bot.id }))),
      );
    const shell = yield* threads.getThreadShell(home.threadId).pipe(Effect.catch(internal));
    if (
      shell === null ||
      shell.activityRunStatus != null ||
      shell.status === "queued" ||
      (yield* runStore.listRuns(bot.id, true)).some(
        (run) => run.chatId === home.id && run.workerId === undefined,
      )
    )
      return false;
    const work = yield* orchestrator
      .getThreadRecords(home.threadId, ["runs", "runtimeRequests"], {
        runStatuses: ["queued", "preparing", "starting", "running", "waiting"],
        runtimeRequestStatuses: ["pending"],
      })
      .pipe(Effect.catch(internal));
    if (Orchestrator.threadHasUnfinishedWork(work)) return false;
    const modelSelection = toModelSelection(bot.defaultModelSelection);
    if (
      bot.accessScope === "host" &&
      modelSelection.instanceId !== home.frozenModelSelection.providerInstanceId &&
      !(yield* bridge.supportsHostAccess(modelSelection.instanceId))
    )
      return yield* new Y3BotsError({
        code: "forbidden",
        reason: "host_access_unsupported",
        botId: bot.id,
      });
    yield* verifyHomeModel(
      bot,
      home,
      shell.runtimeMode,
      modelSelection,
      shell.worktreePath,
      shell.interactionMode,
    );
    const { homeModelSyncPending: _pending, ...chat } = home;
    const record = store.updateChat({
      ...chat,
      frozenModelSelection: bot.defaultModelSelection,
      updatedAt: yield* now,
    });
    if (!modelSelectionsEqual(shell.modelSelection, modelSelection)) {
      const commandId = CommandId.make(`y3-bot-home-model:${yield* random.uuidV4()}`);
      return yield* threads
        .dispatch({
          type: "thread.model-selection.set",
          commandId,
          threadId: home.threadId,
          modelSelection,
        })
        .pipe(
          Effect.provideService(BotDispatch, true),
          Effect.provideService(BotHomeModelSync, { threadId: home.threadId, commandId, record }),
          Effect.as(true),
          Effect.catch((cause) =>
            cause._tag === "OrchestratorProviderSelectionBusyError"
              ? Effect.succeed(false)
              : internal(cause),
          ),
        );
    }
    yield* record;
    return true;
  }, Effect.uninterruptible);
  const retryPendingHomeModel = (bot: BotRecord) =>
    reconcileHomeModel(bot).pipe(
      Effect.catch((cause) =>
        Effect.logWarning("Could not apply the pending Bot Home model", {
          botId: bot.id,
          cause,
        }).pipe(Effect.as(false)),
      ),
    );

  const prepareHomeAdmission = Effect.fn("BotService.prepareHomeAdmission")(function* (
    bot: BotRecord,
    home: BotStore.StoredBotChat,
    autonomous = false,
  ) {
    if (bot.hostAccessRevoking === true) return yield* homeBoundaryError(bot.id);
    if (home.kind !== "home" || !home.homeModelSyncPending) return home;
    if (yield* retryPendingHomeModel(bot)) {
      yield* publish(bot);
      return yield* needChat({ botId: bot.id, chatId: home.id });
    }
    const unavailable = () =>
      new Y3BotsError({
        code: "unavailable",
        botId: bot.id,
        detail: "The current Bot Home model could not be used while its model change is pending.",
      });
    const shell = yield* threads.getThreadShell(home.threadId).pipe(Effect.mapError(unavailable));
    const modelSelection = toModelSelection(home.frozenModelSelection);
    if (shell === null || !modelSelectionsEqual(shell.modelSelection, modelSelection))
      return yield* unavailable();
    yield* verifyHomeModel(
      autonomous ? { ...bot, accessScope: "workspace" } : bot,
      home,
      shell.runtimeMode,
      modelSelection,
      shell.worktreePath,
      shell.interactionMode,
    );
    return home;
  });

  // An empty delta invalidates role presets without rewriting any Bot summaries.
  const publishRolePresetsChanged = serialized(publishIndexDelta([], []));
  const listAtRevision = Effect.fn("BotService.listAtRevision")(function* (
    includeArchived: boolean,
  ) {
    const bots = yield* Effect.forEach(yield* store.list(includeArchived), ensurePrivateHome);
    const activeAssignments = yield* store.listAssignments(hostEnvironmentId);
    return {
      revision: yield* Ref.get(revision),
      bots: yield* Effect.forEach(bots, (bot) => summarize(bot)),
      ...(activeAssignments.length === 0 ? {} : { assignments: activeAssignments }),
      deletedBackingProjectIds: yield* store.listDeletedBackingProjects,
    };
  }, serialized);
  const list = () => listAtRevision(true);
  const subscribeIndex = Stream.unwrap(
    Effect.gen(function* () {
      const sub = yield* PubSub.subscribe(updates);
      const snapshot = yield* listAtRevision(false);
      return Stream.concat(
        Stream.succeed({ type: "snapshot", ...snapshot } satisfies BotIndexEvent),
        Stream.fromSubscription(sub).pipe(
          Stream.filter((event) => event.revision > snapshot.revision),
        ),
      );
    }),
  );
  const changeThreadAuthority = Effect.fn("BotService.changeThreadAuthority")(
    (input: Parameters<typeof assignments.change>[0]) =>
      Effect.uninterruptibleMask((restore) =>
        Effect.gen(function* () {
          const changed = yield* assignments.change(input);
          if (changed.replayed) return changed.result;
          yield* fenceThreadMcp(changed.result.threadId);
          yield* publishIndexDelta([], [], { authorityChanges: [changed.result] });
          const botIds = new Set([changed.previousBotId, changed.result.assignment?.botId]);
          const summaries = restore(
            Effect.gen(function* () {
              const upserted = [];
              for (const id of botIds) {
                if (id === undefined) continue;
                const bot = yield* store.find(id);
                if (bot !== undefined && bot.status !== "archived")
                  upserted.push(yield* summarize(bot));
              }
              return upserted;
            }),
          );
          yield* summaries.pipe(
            Effect.tap((upserted) =>
              upserted.length === 0 ? Effect.void : publishIndexDelta(upserted, []),
            ),
            Effect.catch((cause) =>
              Effect.logWarning("Could not refresh Bot summaries after authority change", {
                cause,
              }),
            ),
          );
          return changed.result;
        }),
      ),
    serializedWithMcpCleanup,
  );
  const liveTasks = Effect.fn("BotService.liveTasks")(function* (botId: BotId) {
    const chats = (yield* store.listChats(botId)).filter(
      ({ status, detachedAt }) => status === "active" && detachedAt === undefined,
    );
    const shells = yield* Effect.forEach(chats, (chat) =>
      orchestrator.getThreadShell(chat.threadId).pipe(
        Effect.map((shell) => ({ chat, shell })),
        Effect.tapError((cause) =>
          Effect.logWarning("Could not read a Bot thread shell", { botId, cause }),
        ),
        Effect.mapError(() => new Y3BotsError({ code: "internal", botId })),
      ),
    );
    const requests = new Map<string, BotPendingTask>();
    const add = (
      chatId: BotChatId,
      threadId: ThreadId,
      request: NonNullable<NonNullable<(typeof shells)[number]["shell"]>["pendingRuntimeRequest"]>,
    ) => {
      if (request.kind === "dynamic_tool_call") return;
      requests.set(request.id, {
        id: request.id,
        chatId,
        threadId,
        status: "needs_you",
        createdAt: DateTime.formatIso(request.createdAt),
        waitingReason: BotWorkers.workerRequestReason(request.kind),
      });
    };
    const owner = yield* store.find(botId);
    const workerShells = [];
    const activeChats = new Set(
      chats.filter((chat) => !BotStore.jobExecutionClosed(chat)).map(({ id }) => id),
    );
    for (const worker of yield* workers.list(botId, true)) {
      const threadId = worker.workerThreadId;
      if (
        threadId === null ||
        worker.authorityRevoked ||
        owner?.status !== "active" ||
        !activeChats.has(worker.chatId)
      )
        continue;
      const scoped = yield* workers.followupRequests(worker, owner.authVersion);
      if (scoped !== undefined) {
        for (const request of scoped) add(worker.chatId, threadId, request);
      } else {
        const shell = yield* orchestrator.getThreadShell(threadId).pipe(
          Effect.tapError((cause) =>
            Effect.logWarning("Could not read a Bot worker shell", { botId, cause }),
          ),
          Effect.mapError(() => new Y3BotsError({ code: "internal", botId })),
        );
        workerShells.push({ chatId: worker.chatId, shell });
      }
    }
    for (const { chatId, shell } of [
      ...shells.map(({ chat, shell }) => ({ chatId: chat.id, shell })),
      ...workerShells,
    ]) {
      if (
        !activeChats.has(chatId) ||
        owner?.status !== "active" ||
        shell?.pendingRuntimeRequest == null
      )
        continue;
      add(chatId, shell.id, shell.pendingRuntimeRequest);
      const records = yield* orchestrator.getThreadRecords(shell.id, ["runtimeRequests"]).pipe(
        Effect.tapError((cause) =>
          Effect.logWarning("Could not read Bot runtime requests", { botId, cause }),
        ),
        Effect.mapError(() => new Y3BotsError({ code: "internal", botId })),
      );
      for (const request of records.runtimeRequests) {
        if (request.status === "pending") add(chatId, shell.id, request);
      }
    }
    return { shells, requests: [...requests.values()] };
  });
  const collectTasks = Effect.fn("BotService.collectTasks")(function* (
    input: BotListTasksInput,
    live?: Effect.Success<ReturnType<typeof liveTasks>>,
  ) {
    const { requests } = live ?? (yield* liveTasks(input.botId));
    const tasks: BotTaskItem[] = [];
    for (const request of requests) {
      if (
        (input.chatId === undefined || input.chatId === request.chatId) &&
        (input.filter === undefined || input.filter === "all" || input.filter === "needs_you")
      ) {
        tasks.push({ kind: "runtime_request", request });
      }
    }
    for (const {
      configSnapshot: _snapshot,
      commandId: _command,
      messageId: _message,
      turnsUsed: _turns,
      originatingHomeMessageId: _origin,
      homeCycleIndex: _cycle,
      ...run
    } of yield* automation.list(input.botId)) {
      if (run.workerId !== undefined || (input.chatId !== undefined && input.chatId !== run.chatId))
        continue;
      const item = { kind: "run", run } as const;
      if (
        input.filter === undefined ||
        input.filter === "all" ||
        input.filter === botTaskBucket(item)
      )
        tasks.push(item);
    }
    for (const worker of yield* workers.list(input.botId)) {
      if (input.chatId !== undefined && input.chatId !== worker.chatId) continue;
      const item = { kind: "worker", worker } as const;
      if (
        input.filter === undefined ||
        input.filter === "all" ||
        input.filter === botTaskBucket(item)
      )
        tasks.push(item);
    }
    const taskUpdatedAt = (item: BotTaskItem) =>
      item.kind === "run"
        ? item.run.updatedAt
        : item.kind === "worker"
          ? item.worker.updatedAt
          : item.request.createdAt;
    return tasks.sort((left, right) => taskUpdatedAt(right).localeCompare(taskUpdatedAt(left)));
  });
  const listTasks = Effect.fn("BotService.listTasks")(function* (input: BotListTasksInput) {
    yield* needBot(input.botId);
    return yield* BotAutomations.pageItems(
      yield* collectTasks(input),
      (item) =>
        item.kind === "run"
          ? item.run.id
          : item.kind === "worker"
            ? item.worker.id
            : item.request.id,
      input,
    );
  });
  const hydrateChatTitles = Effect.fn("BotService.hydrateChatTitles")(function* (
    chats: readonly BotStore.StoredBotChat[],
  ) {
    const threadIds = chats
      .filter((chat) => chat.kind !== "home" && chat.detachedAt === undefined)
      .map(({ threadId }) => threadId);
    const titles = yield* threads.getThreadTitles(threadIds).pipe(
      Effect.tapError((cause) => Effect.logWarning("Could not read Bot chat titles", { cause })),
      Effect.mapError(() => new Y3BotsError({ code: "internal" })),
    );
    return chats.map((chat) =>
      chat.kind !== "home" && chat.detachedAt === undefined && Object.hasOwn(titles, chat.threadId)
        ? { ...chat, title: titles[chat.threadId]! }
        : chat,
    );
  });
  const chatWithTitle = Effect.fn("BotService.chatWithTitle")(function* (
    chat: BotStore.StoredBotChat,
  ) {
    const [hydrated] = yield* hydrateChatTitles([chat]);
    return hydrated!;
  });
  const detail = Effect.fn("BotService.detail")(function* (
    bot: BotRecord,
    includeHostReview = false,
  ) {
    const botId = bot.id;
    const chats = yield* hydrateChatTitles(yield* store.listChats(botId));
    const files = yield* memory.list(botId);
    const activity = yield* coordinatorActivity(botId);
    const tasks = yield* collectTasks({ botId }, activity);
    const isActive = (item: BotTaskItem) =>
      item.kind === "runtime_request" ||
      (item.kind === "run"
        ? item.run.status === "queued" || BotAutomations.isActiveBotRun(item.run)
        : item.worker.status === "queued" || BotAutomations.isActiveBotRun(item.worker));
    const items = [
      ...tasks.filter(isActive),
      ...tasks.filter((item) => !isActive(item)).slice(0, 30),
    ];
    const automations = yield* automation.listAutomations(botId);
    const jobSessions = yield* Effect.forEach(
      chats.filter((chat) => chat.kind === "job"),
      (chat) => jobSessionSummary(bot, chat, activity, includeHostReview),
    );
    const home = chats.find(({ kind }) => kind === "home");
    const homePermissions =
      home === undefined
        ? undefined
        : yield* effectivePermissions(
            bot,
            home,
            activity.shells.find(({ chat }) => chat.id === home.id)?.shell,
            activity.runs.find(
              (run) =>
                run.chatId === home.id &&
                run.workerId === undefined &&
                BotAutomations.isActiveBotRun(run),
            ),
          );
    const statuses = new Map<string, BotMcpRuntimeServerStatus>();
    if (bot.status === "active") {
      for (const { threadId } of chats.filter(
        (chat) => chat.status === "active" && chat.detachedAt === undefined,
      )) {
        for (const status of yield* bridge.mcpRuntimeStatus(threadId)) {
          const last = statuses.get(status.serverName);
          if (
            last === undefined ||
            (last.status === status.status && last.checkedAt < status.checkedAt) ||
            (last.status === "available" && status.status === "unavailable")
          ) {
            statuses.set(status.serverName, status);
          }
        }
      }
    }
    const mcpRuntimeStatus = [...statuses.values()]
      .sort(
        (a, b) =>
          Number(b.status === "unavailable") - Number(a.status === "unavailable") ||
          b.checkedAt.localeCompare(a.checkedAt),
      )
      .slice(0, 64);
    const record = yield* publicBot(bot);
    const reason = yield* bridge.capability(publicCapabilityInput(record));
    return {
      bot: record,
      ...(yield* projectAuthorizationFields(botId)),
      ...(reason === "supported" ? {} : { capabilityReason: reason }),
      chats,
      workers: yield* workers.list(botId),
      items,
      memoryFiles: files,
      automations,
      homeJobReports: yield* jobs.listReports(botId),
      ...(mcpRuntimeStatus.length === 0 ? {} : { mcpRuntimeStatus }),
      jobSessions,
      ...(homePermissions === undefined ? {} : { homePermissions }),
      ...(yield* references.detail(bot)),
    };
  });
  const get = Effect.fn("BotService.get")(function* (
    { botId }: BotIdInput,
    includeHostReview = false,
  ) {
    return yield* detail(yield* ensurePrivateHome(yield* needBot(botId)), includeHostReview);
  }, serialized);
  const getCreateReceipt = Effect.fn("BotService.getCreateReceipt")(function* ({
    clientRequestId,
  }: BotGetCreateReceiptInput): Effect.fn.Return<BotCreateReceipt, Y3BotsError> {
    const receipt = yield* store.findCreateReceipt(clientRequestId);
    if (receipt === undefined) return { status: "missing" };
    const bot = yield* store.find(receipt.botId);
    if (bot === undefined) return { status: "deleted", botId: receipt.botId };
    return { status: "created", bot: yield* detail(yield* ensurePrivateHome(bot)) };
  }, serialized);
  const avatars = yield* RolesAndAvatars.make({ now, serialized, needBot, publish, publicBot });
  interface SkillTargetOptions {
    readonly projectIds?: readonly ProjectId[] | undefined;
    readonly includeExistingWorkspaces?: boolean;
    readonly includeBacking?: boolean;
  }
  const resolveSkillTargets = Effect.fn("BotService.resolveSkillTargets")(function* (
    instanceId: ProviderInstanceId | undefined,
    bot: BotRecord | undefined,
    { projectIds, includeExistingWorkspaces, includeBacking = true }: SkillTargetOptions,
  ) {
    const targets: SkillAuthorizationTarget[] = [];
    if (instanceId === undefined) return targets;
    const authorized = new Set(
      projectIds ??
        (bot === undefined
          ? []
          : (yield* store.projectAuthorizations(bot.id)).map(({ projectId }) => projectId)),
    );
    if (includeBacking && bot?.backingProjectId !== undefined) authorized.add(bot.backingProjectId);
    const readFailed = Effect.tapError((cause) =>
      Effect.logWarning("Could not resolve a Bot skill authorization target", {
        botId: bot?.id,
        cause,
      }),
    );
    const internal = () =>
      new Y3BotsError({ code: "internal", ...(bot === undefined ? {} : { botId: bot.id }) });
    const add = Effect.fnUntraced(function* (
      instanceId: ProviderInstanceId,
      projectId: ProjectId | undefined,
      worktreePath?: string | null,
    ) {
      if (projectId === undefined || !authorized.has(projectId)) return;
      if (worktreePath != null) targets.push({ instanceId, cwd: worktreePath, projectId });
      else {
        const project = yield* projects
          .getById(projectId)
          .pipe(readFailed, Effect.mapError(internal));
        if (Option.isSome(project))
          targets.push({ instanceId, cwd: project.value.workspaceRoot, projectId });
      }
    });
    for (const id of authorized) yield* add(instanceId, id);
    if (includeExistingWorkspaces && bot !== undefined) {
      const chats = (yield* store.listChats(bot.id)).filter(
        ({ detachedAt }) => detachedAt === undefined,
      );
      for (const chat of chats) {
        const shell = yield* threads
          .getThreadShell(chat.threadId)
          .pipe(readFailed, Effect.mapError(internal));
        yield* add(
          chat.frozenModelSelection.providerInstanceId,
          shell?.projectId === chat.projectId ? chat.projectId : undefined,
          shell?.worktreePath,
        );
      }
      for (const worker of yield* workerStore.list(bot.id, true)) {
        if (worker.worktreePath !== null)
          yield* add(
            worker.providerInstanceId,
            chats.find(({ id }) => id === worker.chatId)?.projectId,
            worker.worktreePath,
          );
      }
    }
    return targets;
  });
  const resolveSkillPins = Effect.fn("BotService.resolveSkillPins")(function* (
    bot: BotRecord,
    allowed: readonly string[],
    options: SkillTargetOptions & SkillInspectionOptions = {},
  ) {
    if (allowed.length === 0) return [];
    const instanceId = bot.defaultModelSelection.providerInstanceId;
    const targets = yield* resolveSkillTargets(instanceId, bot, options);
    const { report, pins } = yield* inspectSkills(instanceId, targets, allowed, options);
    const skillIssues = report.skills.filter(({ status }) => status === "unsupported");
    if (skillIssues.length > 0)
      return yield* new Y3BotsError({
        code: "invalid_input",
        detail: "One or more selected Codey skills could not be authorized.",
        skillIssues,
      });
    return pins;
  });
  const checkSkillCompatibility = Effect.fn("BotService.checkSkillCompatibility")(function* (
    input: BotCheckSkillCompatibilityInput,
  ) {
    const bot = input.botId === undefined ? undefined : yield* needBot(input.botId);
    const instanceId = input.providerInstanceId ?? bot?.defaultModelSelection.providerInstanceId;
    const targets =
      input.selectedSkills.length === 0
        ? []
        : yield* resolveSkillTargets(instanceId, bot, {
            includeExistingWorkspaces: true,
            projectIds: input.authorizedProjectIds,
          });
    const { report } = yield* inspectSkills(instanceId, targets, input.selectedSkills, {
      readOnly: true,
      existingPins: bot === undefined ? [] : yield* store.skillPins(bot.id),
    });
    return report;
  });
  const provisionBot = Effect.fn("BotService.provisionBot")(function* (
    input: BotCreateInput,
    {
      onCommit,
      avatarValidated,
    }: {
      onCommit?: (bot: BotRecord) => Effect.Effect<void, Y3BotsError>;
      avatarValidated?: true;
    } = {},
  ) {
    if (input.hostEnvironmentId !== hostEnvironmentId)
      return yield* new Y3BotsError({ code: "invalid_input" });
    const model = toModelSelection(input.defaultModelSelection);
    const ceiling = input.permissionCeiling ?? "read-only";
    const selectedServers = input.enabledMcpServers ?? [];
    const projectId = input.workspaceMode === "project" ? input.projectId : undefined;
    const authorizedProjectIds = [
      ...new Set([
        ...(input.authorizedProjectIds ?? []),
        ...(projectId === undefined ? [] : [projectId]),
      ]),
    ];
    yield* requireMcpSelection(model, ceiling, selectedServers, authorizedProjectIds).pipe(
      Effect.asVoid,
    );
    yield* bridge.requireCapability({ model, ceiling, mcpServers: selectedServers });
    if (!validateBotMemoryContent(input.soul ?? "").ok)
      return yield* new Y3BotsError({ code: "unsafe_memory" });
    if (!avatarValidated) yield* avatars.validateReference(input.avatar, null);
    const id = BotId.make(yield* random.uuidV4());
    return yield* memory.withMutations(({ write, remove }) => {
      let backingProjectId: ProjectId | undefined;
      let homeThreadId: ThreadId | undefined;
      const provision = Effect.gen(function* () {
        yield* Effect.forEach(authorizedProjectIds, sessions.requireExternalProject, {
          discard: true,
        });
        const workspace = yield* memory.initialize(id, true);
        const workspaceProject = yield* sessions.resolveProject({
          botId: id,
          name: input.name,
          workspace,
        });
        backingProjectId = workspaceProject;
        const createdAt = yield* now;
        const bot: BotRecord = {
          id,
          name: input.name,
          avatar: input.avatar,
          role: input.role ?? "",
          defaultModelSelection: input.defaultModelSelection,
          permissionCeiling: input.permissionCeiling ?? "read-only",
          enabledSkills: input.enabledSkills ?? [],
          enabledMcpServers: input.enabledMcpServers ?? [],
          status: "active",
          hostEnvironmentId,
          workspaceMode: input.workspaceMode ?? "isolated",
          backingProjectId: workspaceProject,
          ...(projectId === undefined ? {} : { projectId }),
          homeChatId: BotChatId.make(yield* random.uuidV4()),
          authVersion: 0,
          accessScope: "workspace",
          accessScopeEpoch: 0,
          effectiveAccessScope: "workspace",
          createdAt,
          updatedAt: createdAt,
        };
        const pins = yield* resolveSkillPins(bot, bot.enabledSkills, {
          projectIds: authorizedProjectIds,
        });
        // Project and thread creation publish their own commits and must not inherit our transaction.
        const home = yield* sessions.launch({ bot, kind: "home", title: "Home" });
        homeThreadId = home.threadId;
        const verifyMcp = yield* requireMcpSelection(
          model,
          ceiling,
          selectedServers,
          authorizedProjectIds,
        );
        yield* authorizationCommit(
          store.transaction(
            Effect.gen(function* () {
              yield* verifyMcp;
              yield* store.insert(bot);
              for (const projectId of authorizedProjectIds)
                yield* store.authorizeProject(id, projectId, createdAt);
              if (pins.length > 0) yield* store.saveSkillPins(bot.id, pins);
              yield* write({
                botId: id,
                path: "SOUL.md",
                content: input.soul ?? "",
                expectedRevision: null,
              });
              yield* write({ botId: id, path: "MEMORY.md", content: "", expectedRevision: null });
              yield* store.insertChat(home);
              if (onCommit !== undefined) yield* onCommit(bot);
            }),
          ),
        );
        return bot;
      });
      return provision.pipe(
        Effect.tapError(() =>
          Effect.gen(function* () {
            const logCleanupFailure = (cause: unknown) =>
              Effect.logWarning("Could not clean up resources from failed Bot provisioning", {
                botId: id,
                cause,
              });
            if (homeThreadId !== undefined)
              yield* orchestrator
                .dispatch({
                  type: "thread.delete",
                  threadId: homeThreadId,
                  commandId: CommandId.make(yield* random.uuidV4()),
                  onlyIfUnused: true,
                })
                .pipe(Effect.catch(logCleanupFailure));
            if (backingProjectId !== undefined)
              yield* projects
                .delete({
                  projectId: backingProjectId,
                  commandId: CommandId.make(yield* random.uuidV4()),
                })
                .pipe(Effect.catch(logCleanupFailure));
            yield* remove(id).pipe(Effect.ignore);
          }),
        ),
        Effect.uninterruptible,
      );
    });
  });
  const create = Effect.fn("BotService.create")(function* (input: BotCreateInput) {
    const { clientRequestId } = input;
    let onCommit: ((bot: BotRecord) => Effect.Effect<void, Y3BotsError>) | undefined;
    if (clientRequestId !== undefined) {
      const requestFingerprint = yield* fingerprintCreateRequest(input);
      const receipt = yield* store.findCreateReceipt(clientRequestId);
      if (receipt !== undefined) {
        if (receipt.requestFingerprint !== requestFingerprint)
          return yield* new Y3BotsError({
            code: "conflict",
            botId: receipt.botId,
            detail: "clientRequestId was already used to create a Bot with different parameters.",
          });
        const bot = yield* store.find(receipt.botId);
        if (bot === undefined)
          return yield* new Y3BotsError({ code: "deleted", botId: receipt.botId });
        return yield* detail(yield* ensurePrivateHome(bot));
      }
      onCommit = ({ id: botId, createdAt }) =>
        store.insertCreateReceipt({ clientRequestId, requestFingerprint, botId, createdAt });
    }
    const bot = yield* provisionBot(input, onCommit === undefined ? {} : { onCommit });
    yield* publish(bot);
    return yield* detail(bot);
  }, serialized);
  const migrateIdleChatModel = Effect.fn("BotService.migrateIdleChatModel")(function* (
    bot: BotRecord,
    chat: BotStore.StoredBotChat,
    model: BotModelSelection,
    permissionCeiling?: BotRecord["permissionCeiling"],
  ) {
    if (bot.status !== "active" || chat.status !== "active" || chat.detachedAt !== undefined)
      return yield* new Y3BotsError({
        code: "unavailable",
        botId: bot.id,
        detail: "The Bot chat is inactive.",
      });
    const grant = chat.kind === "job" ? yield* hostGrants.active(chat.id) : undefined;
    if (grant?.state === "granted" || grant?.state === "revoking")
      return yield* jobHostConflict(bot.id);
    const migrated = yield* assignments.migrateIdleModel(
      chat,
      model,
      permissionCeiling === undefined,
      fenceThreadCredential,
      Effect.fnUntraced(function* (thread) {
        yield* bridge
          .assertChatScope(bot, chat)
          .pipe(
            Effect.mapError((error) =>
              error.code === "forbidden"
                ? new Y3BotsError({ ...error, code: "unavailable" })
                : error,
            ),
          );
        const projectId = thread.projectId;
        const ceiling = permissionCeiling ?? chat.permissionCeiling;
        const runtimeMode =
          permissionCeiling === undefined
            ? thread.runtimeMode
            : permissionCeiling === "read-only"
              ? "approval-required"
              : permissionCeiling;
        const policy = yield* bridge.permissions({
          bot,
          projectId,
          ceiling,
          runtimeMode,
          threadOverrides: chat.kind === "assigned" ? thread.toolOverrides : undefined,
        });
        const modelSelection = toModelSelection(model);
        yield* bridge.requireCapability({
          model: modelSelection,
          ceiling: policy.ceiling,
          requestedCeiling: permissionCeiling ?? narrowerBotCeiling(ceiling, runtimeMode),
          mcpServers: policy.tools.mcpServers,
          botId: bot.id,
        });
        if (
          !(yield* threads
            .isProviderInstanceEnabledForProject({
              projectId,
              instanceId: modelSelection.instanceId,
            })
            .pipe(
              Effect.tapError((cause) =>
                Effect.logWarning("Could not check provider project settings", {
                  botId: bot.id,
                  cause,
                }),
              ),
              Effect.mapError(() => new Y3BotsError({ code: "internal", botId: bot.id })),
            ))
        )
          return yield* new Y3BotsError({
            code: "invalid_input",
            botId: bot.id,
            detail: "The provider is disabled for this project.",
          });
        const project = yield* projects.getById(projectId).pipe(
          Effect.tapError((cause) =>
            Effect.logWarning("Could not read the Bot chat project", { botId: bot.id, cause }),
          ),
          Effect.mapError(() => new Y3BotsError({ code: "internal", botId: bot.id })),
        );
        const cwd = thread.worktreePath ?? Option.getOrUndefined(project)?.workspaceRoot;
        if (
          cwd === undefined ||
          !(yield* fileSystem.stat(cwd).pipe(
            Effect.map(({ type }) => type === "Directory"),
            Effect.orElseSucceed(() => false),
          ))
        )
          return yield* new Y3BotsError({
            code: "unavailable",
            botId: bot.id,
            detail: "The Bot chat checkout is unavailable.",
          });
        yield* yield* requireMcpSelection(
          modelSelection,
          policy.ceiling,
          policy.requestedMcpServers,
          [projectId],
          policy.tools.mcpServers,
          { projectId, cwd },
        );
        if (policy.tools.skills.length > 0) {
          const existingPins = yield* store.skillPins(bot.id);
          const { report, pins } = yield* inspectSkills(
            modelSelection.instanceId,
            [{ instanceId: modelSelection.instanceId, projectId, cwd }],
            policy.tools.skills,
            { readOnly: true, existingPins },
          );
          const skillIssues = report.skills.filter(({ status }) => status === "unsupported");
          if (
            skillIssues.length > 0 ||
            pins.some(
              (candidate) =>
                !existingPins.some(
                  (pin) =>
                    pin.name === candidate.name &&
                    pin.path === candidate.path &&
                    pin.sha256 === candidate.sha256,
                ),
            )
          )
            return yield* new Y3BotsError({
              code: "invalid_input",
              botId: bot.id,
              skillIssues,
              detail:
                "The new model cannot use the retained Skill authorizations in this checkout.",
            });
        }
        if (permissionCeiling !== undefined)
          return {
            permissionCeiling: policy.ceiling,
            runtimeMode: policy.runtimeMode,
            interactionMode: policy.readOnly ? ("plan" as const) : ("default" as const),
          };
      }),
    );
    if (migrated.status === "synced") {
      if (grant?.state === "requested")
        yield* hostGrants.close(grant.request_id, "downgraded", yield* now);
      if (!(yield* completePermissionTeardown(bot.id, migrated.teardownThreads)))
        return yield* homeBoundaryError(bot.id);
    }
    return migrated;
  });

  const modelSyncStatus = (error: Y3BotsError): BotModelSyncReport["jobs"][number]["status"] => {
    if (error.blockingReasonCode === "runtime_request_pending" && error.detail === undefined)
      return "pending_approval";
    if (error.blockingReasonCode !== undefined) return "busy";
    switch (error.reason) {
      case "provider_unavailable":
      case "provider_unauthenticated":
      case "provider_network_error":
      case "model_unavailable":
        return "unavailable";
      case undefined:
        break;
      default:
        return "incompatible";
    }
    if (
      error.mcpIssues !== undefined ||
      error.skillIssues !== undefined ||
      error.code === "invalid_input"
    )
      return "incompatible";
    return error.code === "unavailable" ? "unavailable" : "failed";
  };

  const beginHomeBoundary = (
    bot: BotRecord,
    at: string,
    accessScope = bot.accessScope,
  ): BotRecord => ({
    ...bot,
    accessScope,
    accessScopeEpoch: bot.accessScopeEpoch + 1,
    hostAccessRevoking: true,
    updatedAt: BotStore.nextBotUpdatedAt(bot.updatedAt, at),
    ...(accessScope === bot.accessScope
      ? {}
      : accessScope === "host"
        ? { accessScopeGrantedAt: at }
        : { accessScopeRevokedAt: at }),
  });
  const homeBoundaryError = (botId: BotId) =>
    new Y3BotsError({ code: "unavailable", reason: "host_access_teardown_unconfirmed", botId });
  const commitHomeBoundary = Effect.fn("BotService.commitHomeBoundary")(function* (
    current: BotRecord,
    next: BotRecord,
    home: BotStore.StoredBotChat | undefined,
  ) {
    const threadId = home?.threadId ?? ThreadId.make(`${BOT_THREAD_PREFIX}${next.homeChatId}`);
    yield* authorizationCommit(
      store
        .transaction(
          Effect.gen(function* () {
            yield* store.update(next, { expectedUpdatedAt: current.updatedAt });
            yield* store.advancePermissionEpoch(threadId, true);
            if (home !== undefined) yield* store.revokeNativeMessages(home.id);
          }),
        )
        .pipe(Effect.andThen(fenceThreadCredential(threadId))),
    );
  }, Effect.uninterruptible);
  const confirmPermissionTeardown = (botId: BotId, threadId: ThreadId, retry: boolean) =>
    providerSessions.recreateBotSession(threadId, { retry }).pipe(
      Effect.as(true),
      Effect.catchCause((cause) =>
        Effect.logWarning("Could not confirm Bot session teardown", {
          botId,
          threadId,
          cause,
        }).pipe(Effect.as(false)),
      ),
    );
  const completePermissionTeardown = Effect.fn("BotService.completePermissionTeardown")(function* (
    botId: BotId,
    threadIds: readonly ThreadId[],
    retry = false,
  ) {
    const results = yield* Effect.forEach(
      threadIds,
      (threadId) =>
        confirmPermissionTeardown(botId, threadId, retry).pipe(
          Effect.tap((closed) =>
            closed ? authorizationCommit(store.finishPermissionTeardown(threadId)) : Effect.void,
          ),
        ),
      { concurrency: 4 },
    );
    return results.every(Boolean);
  }, Effect.uninterruptible);
  const completeHomeBoundary = Effect.fn("BotService.completeHomeBoundary")(function* (
    pending: BotRecord,
    home: BotStore.StoredBotChat | undefined,
    retry = false,
  ) {
    const threadId = home?.threadId ?? ThreadId.make(`${BOT_THREAD_PREFIX}${pending.homeChatId}`);
    const closed = yield* confirmPermissionTeardown(pending.id, threadId, retry);
    const { hostAccessRevoking: _barrier, hostAccessError: _error, ...ready } = pending;
    const bot: BotRecord = closed
      ? {
          ...ready,
          ...(retry ? { updatedAt: BotStore.nextBotUpdatedAt(pending.updatedAt, yield* now) } : {}),
        }
      : {
          ...pending,
          hostAccessError: "Could not confirm that the previous Bot provider session exited.",
        };
    yield* authorizationCommit(
      store.transaction(
        Effect.gen(function* () {
          yield* store.update(bot, { expectedUpdatedAt: pending.updatedAt });
          if (closed) yield* store.finishPermissionTeardown(threadId);
        }),
      ),
    );
    if (!closed) {
      yield* publish(bot, true);
      return yield* homeBoundaryError(bot.id);
    }
    return bot;
  }, Effect.uninterruptible);
  const retryHomeBoundary = Effect.fn("BotService.retryHomeBoundary")(function* (bot: BotRecord) {
    const home = yield* store.findChat(bot.id, bot.homeChatId);
    const pending =
      bot.accessScope === "workspace" ? bot : beginHomeBoundary(bot, yield* now, "workspace");
    if (pending !== bot) yield* commitHomeBoundary(bot, pending, home);
    const ready = yield* completeHomeBoundary(pending, home, true);
    yield* publish(ready, true);
    return ready;
  }, Effect.uninterruptible);
  const retryChatTeardowns = Effect.fn("BotService.retryChatTeardowns")(function* (
    bot: BotRecord,
    chatId?: BotChatId,
  ) {
    const homeThread = (yield* store.findChat(bot.id, bot.homeChatId))?.threadId;
    const pending = new Set<ThreadId>();
    for (const owner of yield* permissionOwners(bot.id)) {
      if (
        owner.threadId === null ||
        owner.threadId === homeThread ||
        (chatId !== undefined && owner.chatId !== chatId)
      )
        continue;
      const grant = yield* hostGrants.active(owner.chatId);
      if (grant?.state !== "revoking" && (yield* store.permissionTeardownPending(owner.threadId)))
        pending.add(owner.threadId);
    }
    if (pending.size === 0) return;
    const closed = yield* completePermissionTeardown(bot.id, [...pending], true);
    yield* publish(bot, true);
    if (!closed) return yield* homeBoundaryError(bot.id);
  }, Effect.uninterruptible);
  const jobHostConflict = (botId: BotId) =>
    new Y3BotsError({
      code: "conflict",
      botId,
      detail: "The Job or its Host Access request changed. Refresh and try again.",
    });
  const readJobHostGrant = Effect.fn("BotService.readJobHostGrant")(function* (requestId: string) {
    const row = yield* hostGrants.find(requestId);
    if (row === undefined) return yield* new Y3BotsError({ code: "not_found" });
    return row;
  });
  const fenceJobHostGrant = Effect.fn("BotService.fenceJobHostGrant")(function* (
    chat: BotStore.StoredBotChat,
    requestId: string,
    reason: BotJobHostGrants.JobHostCloseReason,
  ) {
    const at = yield* now;
    yield* authorizationCommit(
      store
        .transaction(
          Effect.gen(function* () {
            if (!(yield* hostGrants.fence(requestId, reason, at))) return;
            yield* store.advancePermissionEpoch(chat.threadId, true);
            yield* store.revokeNativeMessages(chat.id);
          }),
        )
        .pipe(Effect.andThen(fenceThreadCredential(chat.threadId))),
    );
  }, Effect.uninterruptible);
  const closeJobHostGrant = Effect.fn("BotService.closeJobHostGrant")(function* (
    chat: BotStore.StoredBotChat,
    reason: BotJobHostGrants.JobHostCloseReason,
    retry = false,
  ) {
    const row = yield* hostGrants.active(chat.id);
    if (row === undefined) return null;
    if (row.state === "requested") {
      yield* hostGrants.close(row.request_id, reason, yield* now);
    } else {
      if (row.state === "granted") yield* fenceJobHostGrant(chat, row.request_id, reason);
      const settle = Effect.gen(function* () {
        if (row.target_run_id === null) return;
        const run = yield* projection.getRun(chat.threadId, row.target_run_id);
        if (
          run == null ||
          run.completedAt !== null ||
          run.userMessageId !== BotJobHostGrants.jobHostMessageId(row.request_id)
        )
          return;
        yield* orchestrator.dispatch({
          type: "run.interrupt",
          threadId: chat.threadId,
          runId: run.id,
          commandId: CommandId.make(`y3-bot-job-host-interrupt:${row.request_id}`),
          reason: "Job Host Access ended",
          holdQueue: true,
          allowAlreadySettled: true,
        });
      });
      yield* settle.pipe(
        Effect.catch((cause) => Effect.logWarning("Could not interrupt Job Host run", { cause })),
      );
      const exited = yield* confirmPermissionTeardown(chat.botId, chat.threadId, retry);
      const settled =
        exited &&
        (yield* Effect.gen(function* () {
          if (row.target_run_id === null) return true;
          const run = yield* projection.getRun(chat.threadId, row.target_run_id);
          if (
            run == null ||
            run.completedAt !== null ||
            run.userMessageId !== BotJobHostGrants.jobHostMessageId(row.request_id)
          )
            return true;
          yield* threads.forceStopThread({ threadId: chat.threadId, runId: run.id });
          return (yield* projection.getRun(chat.threadId, run.id))?.completedAt != null;
        }).pipe(
          Effect.catch((cause) =>
            Effect.logWarning("Could not settle Job Host run", { cause }).pipe(Effect.as(false)),
          ),
        ));
      if (settled) {
        const at = yield* now;
        yield* authorizationCommit(
          store.transaction(
            Effect.gen(function* () {
              yield* store.finishPermissionTeardown(chat.threadId);
              yield* hostGrants.close(row.request_id, row.close_reason ?? reason, at);
            }),
          ),
        );
      }
    }
    return BotJobHostGrants.summarize(yield* readJobHostGrant(row.request_id));
  }, Effect.uninterruptible);
  const requireJobHostIdle = Effect.fn("BotService.requireJobHostIdle")(function* (
    bot: BotRecord,
    chat: BotStore.StoredBotChat,
  ) {
    const conflict = jobHostConflict(bot.id);
    const records = yield* orchestrator
      .getThreadRecords(chat.threadId, ["runs", "subagents"])
      .pipe(Effect.mapError(() => conflict));
    const { thread } = records;
    if (
      bot.status !== "active" ||
      chat.status !== "active" ||
      BotStore.jobExecutionClosed(chat) ||
      thread.deletedAt !== null ||
      thread.archivedAt !== null ||
      thread.interactionMode === "plan" ||
      !modelSelectionsEqual(thread.modelSelection, toModelSelection(chat.frozenModelSelection)) ||
      records.runs.some((run) => run.completedAt === null) ||
      records.subagents.some((worker) => worker.completedAt === null) ||
      (yield* runStore.listRuns(bot.id, true)).some((run) => run.chatId === chat.id) ||
      (yield* workerStore.list(bot.id, true)).some((worker) => worker.chatId === chat.id) ||
      (yield* store.permissionTeardownPending(chat.threadId))
    )
      return yield* conflict;
    return records;
  });
  const confirmJobHostAccess = Effect.fn("BotService.confirmJobHostAccess")(function* (
    input: typeof BotConfirmJobHostAccessInput.Type,
  ) {
    const bot = yield* needBot(input.botId);
    const chat = yield* coordinatorJob(bot, input.chatId);
    const row = yield* readJobHostGrant(input.requestId);
    const conflict = jobHostConflict(bot.id);
    if (
      row.bot_id !== bot.id ||
      row.chat_id !== chat.id ||
      row.state !== "requested" ||
      row.expected_job_generation !== input.expectedJobGeneration ||
      row.expected_job_generation !== (chat.jobControlGeneration ?? 0) ||
      row.scope_epoch !== input.expectedScopeEpoch ||
      row.scope_epoch !== (yield* store.permissionEpoch(chat.threadId)) ||
      row.expires_at <= (yield* now)
    )
      return yield* conflict;
    yield* requireJobHostIdle(bot, chat);
    const summary = yield* jobSessionSummary(bot, chat, yield* coordinatorActivity(bot.id));
    if (input.expectedUpdatedAt !== summary.updatedAt) return yield* conflict;
    const policy = yield* bridge.permissions({
      bot,
      projectId: chat.projectId,
      ceiling: chat.permissionCeiling,
      runtimeMode: "full-access",
    });
    if (policy.ceiling !== "full-access")
      return yield* new Y3BotsError({
        code: "forbidden",
        reason: "full_access_required",
        botId: bot.id,
      });
    const model = toModelSelection(chat.frozenModelSelection);
    const strictProtocol = yield* bridge.requireCapability({
      model,
      ceiling: policy.ceiling,
      hostAccess: true,
      mcpServers: policy.tools.mcpServers,
      botId: bot.id,
    });
    if (strictProtocol !== 4)
      return yield* new Y3BotsError({
        code: "forbidden",
        reason: "host_access_unsupported",
        botId: bot.id,
      });
    yield* bridge.verifyJobHostRoute(chat);
    const messageId = MessageId.make(BotJobHostGrants.jobHostMessageId(row.request_id));
    yield* Effect.uninterruptible(
      Effect.gen(function* () {
        const target = yield* orchestrator.withThreadAuthorityLocks(
          [chat.threadId],
          authorizationCommit(
            store
              .transaction(
                Effect.gen(function* () {
                  const current = yield* needJob(input);
                  const { runs } = yield* requireJobHostIdle(bot, current);
                  const at = yield* now;
                  if (
                    (current.jobControlGeneration ?? 0) !== input.expectedJobGeneration ||
                    (yield* jobSessionSummary(bot, current, yield* coordinatorActivity(bot.id)))
                      .updatedAt !== input.expectedUpdatedAt ||
                    row.expires_at <= at ||
                    (yield* store.permissionEpoch(chat.threadId)) !== row.scope_epoch
                  )
                    return yield* conflict;
                  yield* bridge.assertChatScope(bot, chat);
                  const live = yield* bridge.permissions({
                    bot,
                    projectId: chat.projectId,
                    ceiling: chat.permissionCeiling,
                    runtimeMode: "full-access",
                  });
                  if (live.ceiling !== "full-access") return yield* conflict;
                  // The command acceptance hook checks the exact reserved root before publishing its effects.
                  const runId = idAllocator.derive.run({
                    threadId: chat.threadId,
                    ordinal: runs.reduce((max, run) => Math.max(max, run.ordinal), 0) + 1,
                  });
                  yield* store.advancePermissionEpoch(chat.threadId, true);
                  yield* store.revokeNativeMessages(chat.id);
                  yield* hostGrants.grant(
                    row.request_id,
                    runId,
                    row.scope_epoch + 1,
                    at,
                    bridge.jobHostBootId,
                  );
                  return runId;
                }),
              )
              .pipe(Effect.tap(() => fenceThreadCredential(chat.threadId))),
          ),
        );
        if (!(yield* confirmPermissionTeardown(bot.id, chat.threadId, false))) {
          yield* fenceJobHostGrant(chat, row.request_id, "failed");
          yield* publish(bot, true);
          return yield* homeBoundaryError(bot.id);
        }
        yield* authorizationCommit(store.finishPermissionTeardown(chat.threadId));
        const dispatched = yield* threads
          .dispatch({
            type: "message.dispatch",
            commandId: CommandId.make(messageId),
            messageId,
            threadId: chat.threadId,
            modelSelection: model,
            text: row.task_prompt,
            attachments: [],
            freshContext: true,
            createdBy: "system",
            creationSource: "server",
            dispatchMode: { type: "start_immediately" },
          })
          .pipe(Effect.provideService(BotDispatch, true), Effect.result);
        if (
          dispatched._tag === "Failure" ||
          !dispatched.success.storedEvents.some(
            ({ event }) => event.type === "run.created" && event.payload.id === target,
          )
        ) {
          yield* closeJobHostGrant(chat, "failed");
          yield* publish(bot, true);
          return yield* conflict;
        }
      }),
    );
    yield* publish(bot, true);
    return BotJobHostGrants.summarize(yield* readJobHostGrant(row.request_id));
  }, serializedWithMcpCleanup);
  const denyJobHostAccess = Effect.fn("BotService.denyJobHostAccess")(function* (
    input: typeof BotDenyJobHostAccessInput.Type,
  ) {
    const bot = yield* needBot(input.botId);
    const chat = yield* needJob(input);
    const row = yield* readJobHostGrant(input.requestId);
    if (
      row.bot_id !== bot.id ||
      row.chat_id !== chat.id ||
      row.state !== "requested" ||
      (input.expectedJobGeneration !== undefined &&
        input.expectedJobGeneration !== (chat.jobControlGeneration ?? 0))
    )
      return yield* jobHostConflict(bot.id);
    yield* hostGrants.close(row.request_id, "denied", yield* now);
    yield* publish(bot, true);
    return BotJobHostGrants.summarize(yield* readJobHostGrant(row.request_id));
  }, serialized);
  const revokeJobHostAccess = Effect.fn("BotService.revokeJobHostAccess")(function* (
    input: typeof BotRevokeJobHostAccessInput.Type,
  ) {
    const bot = yield* needBot(input.botId);
    const chat = yield* needJob(input);
    const row = yield* hostGrants.active(chat.id);
    if (input.requestId !== undefined && row?.request_id !== input.requestId) {
      const previous = yield* readJobHostGrant(input.requestId);
      if (previous.bot_id === bot.id && previous.chat_id === chat.id && previous.state === "closed")
        return BotJobHostGrants.summarize(previous);
      return yield* jobHostConflict(bot.id);
    }
    const grant = yield* closeJobHostGrant(chat, "revoked", true);
    yield* publish(bot, true);
    return grant;
  }, serializedWithMcpCleanup);
  const grantHostAccess = Effect.fn("BotService.grantHostAccess")(function* (
    input: BotGrantHostAccessInput,
  ) {
    const bot = yield* needBot(input.botId);
    const fail = (
      reason: "full_access_required" | "host_access_unsupported" | "confirmation_required",
    ) => new Y3BotsError({ code: "forbidden", reason, botId: bot.id });
    if (input.confirmed !== true) return yield* fail("confirmation_required");
    if (bot.updatedAt !== input.expectedUpdatedAt)
      return yield* new Y3BotsError({ code: "conflict", botId: bot.id });
    if (bot.hostAccessRevoking === true) return yield* homeBoundaryError(bot.id);
    const home = yield* needChat({ botId: bot.id, chatId: bot.homeChatId });
    const shell = yield* threads
      .getThreadShell(home.threadId)
      .pipe(Effect.mapError(() => fail("host_access_unsupported")));
    if (
      bot.status !== "active" ||
      home.kind !== "home" ||
      home.status !== "active" ||
      shell === null
    )
      return yield* fail("host_access_unsupported");
    const policy = yield* bridge.permissions({
      bot,
      projectId: home.projectId,
      ceiling: home.permissionCeiling,
      runtimeMode: shell.runtimeMode,
    });
    if (policy.ceiling !== "full-access") return yield* fail("full_access_required");
    if (!(yield* bridge.supportsHostAccess(home.frozenModelSelection.providerInstanceId)))
      return yield* fail("host_access_unsupported");
    if (bot.accessScope === "host") return yield* publicBot(bot);
    return yield* Effect.uninterruptible(
      Effect.gen(function* () {
        const next = beginHomeBoundary(bot, yield* now, "host");
        yield* commitHomeBoundary(bot, next, home);
        const granted = yield* completeHomeBoundary(next, home);
        yield* publish(granted);
        return yield* publicBot(granted);
      }),
    );
  }, serializedWithMcpCleanup);
  const revokeHostAccess = Effect.fn("BotService.revokeHostAccess")(
    function* (input: BotRevokeHostAccessInput) {
      const bot = yield* needBot(input.botId);
      if (bot.updatedAt !== input.expectedUpdatedAt)
        return yield* new Y3BotsError({ code: "conflict", botId: bot.id });
      if (bot.hostAccessRevoking === true) return yield* publicBot(yield* retryHomeBoundary(bot));
      if (bot.accessScope === "workspace") return yield* publicBot(bot);
      const home = yield* store.findChat(bot.id, bot.homeChatId);
      const next = beginHomeBoundary(bot, yield* now, "workspace");
      yield* commitHomeBoundary(bot, next, home);
      const revoked = yield* completeHomeBoundary(next, home);
      yield* publish(revoked, true);
      return yield* publicBot(revoked);
    },
    Effect.uninterruptible,
    serializedWithMcpCleanup,
  );

  const update = Effect.fn("BotService.update")(function* ({
    botId,
    expectedAuthVersion,
    expectedUpdatedAt,
    reauthorizeSkills,
    modelSyncScope = "home_only",
    ...patch
  }: BotUpdateInput) {
    const sameAllowlist = (left: readonly string[], right: readonly string[]) =>
      left.every((entry) => right.includes(entry)) && right.every((entry) => left.includes(entry));
    let current = yield* needBot(botId);
    if (
      (expectedAuthVersion !== undefined &&
        (yield* publicBot(current)).authVersion !== expectedAuthVersion) ||
      (expectedUpdatedAt !== undefined && current.updatedAt !== expectedUpdatedAt)
    )
      return yield* new Y3BotsError({ code: "conflict", botId });
    if (patch.permissionCeiling !== undefined) {
      if (current.hostAccessRevoking === true) current = yield* retryHomeBoundary(current);
      yield* retryChatTeardowns(current);
    }
    const updated = { ...current, ...patch };
    const changedSkills = !sameAllowlist(updated.enabledSkills, current.enabledSkills);
    const addedSkills = updated.enabledSkills.filter(
      (name) => !current.enabledSkills.includes(name),
    );
    if (reauthorizeSkills && (!patch.enabledSkills?.length || changedSkills))
      return yield* new Y3BotsError({ code: "invalid_input", botId });
    const addedMcp = updated.enabledMcpServers.some(
      (name) => !current.enabledMcpServers.includes(name),
    );
    const changedCeiling = updated.permissionCeiling !== current.permissionCeiling;
    const downgrade =
      changedCeiling &&
      narrowerBotCeiling(current.permissionCeiling, updated.permissionCeiling) ===
        updated.permissionCeiling;
    const providerChanged =
      updated.defaultModelSelection.providerInstanceId !==
      current.defaultModelSelection.providerInstanceId;
    if (downgrade) {
      for (const grant of yield* hostGrants.listActive(botId)) {
        const chat = yield* store.findChat(botId, grant.chat_id);
        if (chat !== undefined) yield* closeJobHostGrant(chat, "downgraded");
      }
    }
    const needsHomeBoundary = downgrade || (providerChanged && current.accessScope === "host");
    if (needsHomeBoundary && current.hostAccessRevoking === true)
      return yield* homeBoundaryError(botId);
    if (
      providerChanged &&
      !downgrade &&
      current.accessScope === "host" &&
      !(yield* bridge.supportsHostAccess(updated.defaultModelSelection.providerInstanceId))
    )
      return yield* new Y3BotsError({
        code: "forbidden",
        reason: "host_access_unsupported",
        botId,
      });
    const nextScope = downgrade ? "workspace" : updated.accessScope;
    const bulkModelOnly =
      modelSyncScope === "home_and_idle_jobs" &&
      !reauthorizeSkills &&
      !changedSkills &&
      !changedCeiling &&
      sameAllowlist(updated.enabledMcpServers, current.enabledMcpServers);
    const changedModel = !modelSelectionsEqual(
      toModelSelection(current.defaultModelSelection),
      toModelSelection(updated.defaultModelSelection),
    );
    const home = changedModel ? yield* store.findChat(botId, current.homeChatId) : undefined;
    const changedModelOrCeiling = changedModel || changedCeiling;
    const onlyNarrows =
      downgrade &&
      patch.defaultModelSelection === undefined &&
      !addedMcp &&
      !reauthorizeSkills &&
      addedSkills.length === 0;
    const mustValidateMcp = (changedModelOrCeiling && !onlyNarrows) || addedMcp;
    if (
      !reauthorizeSkills &&
      updated.defaultModelSelection.providerInstanceId !==
        current.defaultModelSelection.providerInstanceId
    ) {
      const retainedSkills = updated.enabledSkills.filter((name) =>
        current.enabledSkills.includes(name),
      );
      if (retainedSkills.length > 0)
        yield* resolveSkillPins(updated, retainedSkills, {
          readOnly: true,
          existingPins: yield* store.skillPins(botId),
          ...(addedSkills.length === 0
            ? {
                projectIds: home?.projectId === undefined ? [] : [home.projectId],
                includeBacking: false,
              }
            : {}),
        });
    }
    // Revoking a skill must not bless edits made by the Bot to any skill that remains enabled.
    const newPins = yield* resolveSkillPins(
      updated,
      reauthorizeSkills ? updated.enabledSkills : addedSkills,
      { includeExistingWorkspaces: true },
    );
    const verifyMcp = mustValidateMcp
      ? yield* requireMcpSelection(
          toModelSelection(updated.defaultModelSelection),
          updated.permissionCeiling,
          updated.enabledMcpServers,
          bulkModelOnly
            ? home?.projectId === undefined
              ? []
              : [home.projectId]
            : (yield* projectAuthorizationFields(botId)).authorizedProjectIds,
        ).pipe(Effect.mapError((error) => new Y3BotsError({ ...error, botId })))
      : Effect.void;
    if (mustValidateMcp || addedSkills.length > 0 || reauthorizeSkills) {
      yield* bridge.requireCapability({
        model: toModelSelection(updated.defaultModelSelection),
        ceiling: updated.permissionCeiling,
        mcpServers: [],
        botId,
      });
    }
    if (home?.kind === "home") {
      const shell = yield* threads.getThreadShell(home.threadId).pipe(
        Effect.tapError((cause) =>
          Effect.logWarning("Could not read the Bot Home runtime", { botId, cause }),
        ),
        Effect.mapError(() => new Y3BotsError({ code: "internal", botId })),
      );
      if (!downgrade)
        yield* validateHomeModel(
          { ...updated, accessScope: nextScope },
          home,
          shell?.runtimeMode ?? "approval-required",
          toModelSelection(updated.defaultModelSelection),
          shell?.interactionMode,
        );
    }
    const { bot, changedAuthority } = yield* commitAndFenceMcp(
      store.transaction(
        Effect.gen(function* () {
          yield* verifyMcp;
          if (patch.avatar !== undefined) {
            yield* avatars.validateReference(patch.avatar, botId);
            if (!RolesAndAvatars.avatarsEqual(patch.avatar, current.avatar)) {
              yield* avatars.clearAvatarHistory(botId);
            }
          }
          const changedAuthority =
            reauthorizeSkills === true ||
            changedSkills ||
            updated.permissionCeiling !== current.permissionCeiling ||
            !sameAllowlist(updated.enabledMcpServers, current.enabledMcpServers);
          const at = yield* now;
          const edited = {
            ...updated,
            updatedAt: BotStore.nextBotUpdatedAt(current.updatedAt, at),
            authVersion: changedAuthority ? current.authVersion + 1 : current.authVersion,
          };
          const bot = needsHomeBoundary ? beginHomeBoundary(edited, at, nextScope) : edited;
          if (needsHomeBoundary && home !== undefined) yield* store.revokeNativeMessages(home.id);
          yield* store.update(bot, {
            ...(expectedAuthVersion === undefined
              ? {}
              : { expectedAuthVersion: current.authVersion }),
            ...(expectedUpdatedAt === undefined ? {} : { expectedUpdatedAt: current.updatedAt }),
          });
          if (reauthorizeSkills || changedSkills) {
            const retained = reauthorizeSkills
              ? []
              : (yield* store.skillPins(botId)).filter(({ name }) =>
                  bot.enabledSkills.includes(name),
                );
            yield* store.saveSkillPins(botId, [...retained, ...newPins]);
          }
          if (home?.kind === "home")
            yield* store.updateChat({ ...home, homeModelSyncPending: true });
          if (changedAuthority) yield* automation.clearQueued(bot.id, "authorization_revoked");
          const homeThreadId =
            home?.threadId ?? ThreadId.make(`${BOT_THREAD_PREFIX}${bot.homeChatId}`);
          const affected = new Set<ThreadId>(needsHomeBoundary ? [homeThreadId] : []);
          if (changedAuthority) {
            for (const { threadId } of yield* permissionOwners(bot.id)) {
              if (threadId !== null) affected.add(threadId);
            }
          }
          for (const threadId of affected)
            yield* store.advancePermissionEpoch(
              threadId,
              downgrade || (needsHomeBoundary && threadId === homeThreadId),
            );
          return {
            bot,
            changedAuthority,
            threadIds: [...affected],
            additionalTeardowns: downgrade ? [...affected].filter((id) => id !== homeThreadId) : [],
          };
        }),
      ),
      ({ threadIds }) => (threadIds.length > 0 ? { botId, threadIds } : undefined),
    ).pipe(
      Effect.flatMap(({ bot, changedAuthority, additionalTeardowns }) =>
        Effect.gen(function* () {
          const closed = yield* completePermissionTeardown(botId, additionalTeardowns);
          const ready = needsHomeBoundary ? yield* completeHomeBoundary(bot, home) : bot;
          if (!closed) {
            yield* publish(ready, true);
            return yield* homeBoundaryError(botId);
          }
          return { bot: ready, changedAuthority };
        }),
      ),
      Effect.uninterruptible,
    );
    if (changedAuthority) {
      yield* invalidateThreadAuthority(bot);
      yield* workers.tick(bot);
      yield* automation.reconcile(bot);
    } else if (gateway !== undefined) {
      yield* deferMcp(gateway.pendingBotCleanup(botId));
    }
    let modelSync: BotModelSyncReport | undefined;
    if (patch.defaultModelSelection !== undefined) {
      const homeResult = yield* reconcileHomeModel(bot).pipe(Effect.result);
      let homeStatus: BotModelSyncReport["home"];
      if (homeResult._tag === "Failure") {
        yield* Effect.logWarning("Could not apply the pending Bot Home model", {
          botId,
          cause: homeResult.failure,
        });
        homeStatus = "failed";
      } else if (homeResult.success) {
        homeStatus = "applied";
      } else {
        const currentHome = yield* store.findChat(botId, bot.homeChatId);
        homeStatus =
          currentHome?.kind !== "home" || currentHome.status !== "active"
            ? "failed"
            : currentHome.homeModelSyncPending
              ? "pending"
              : "unchanged";
      }
      const results: BotModelSyncReport["jobs"][number][] = [];
      if (modelSyncScope === "home_and_idle_jobs") {
        const chats = yield* hydrateChatTitles(
          (yield* store.listChats(botId)).filter(
            (chat) =>
              chat.kind === "job" && chat.status === "active" && chat.detachedAt === undefined,
          ),
        );
        for (const chat of chats) {
          const result = yield* migrateIdleChatModel(bot, chat, bot.defaultModelSelection).pipe(
            Effect.result,
          );
          if (result._tag === "Success") {
            results.push({ chatId: chat.id, title: chat.title, status: result.success.status });
          } else {
            const error = result.failure;
            const status = modelSyncStatus(error);
            if (status === "failed")
              yield* Effect.logWarning("Could not sync the Bot Job model", {
                botId,
                chatId: chat.id,
                cause: error,
              });
            results.push({
              chatId: chat.id,
              title: chat.title,
              status,
              reason:
                error.blockingReasonCode === "runtime_request_pending" && error.detail !== undefined
                  ? error.detail
                  : (error.blockingReasonCode ?? error.reason ?? error.detail ?? error.code),
            });
          }
        }
      }
      modelSync = { home: homeStatus, jobs: results };
    } else {
      yield* retryPendingHomeModel(bot);
    }
    yield* publish(bot);
    return { ...(yield* publicBot(bot)), ...(modelSync === undefined ? {} : { modelSync }) };
  }, serializedWithMcpCleanup);
  const setStatus = Effect.fn("BotService.setStatus")(function* (
    { botId }: BotIdInput,
    status: BotStatus,
    allowedFrom: ReadonlyArray<BotStatus>,
  ) {
    const previous = yield* needBot(botId);
    if (status !== previous.status && !allowedFrom.includes(previous.status))
      return yield* new Y3BotsError({ code: "invalid_transition", botId });
    const verifyMcp =
      status === "active"
        ? yield* requireMcpSelection(
            toModelSelection(previous.defaultModelSelection),
            previous.permissionCeiling,
            previous.enabledMcpServers,
            (yield* projectAuthorizationFields(botId)).authorizedProjectIds,
          )
        : Effect.void;
    if (status === "active")
      yield* bridge.requireCapability({ ...capabilityInput(previous), botId });
    if (status === previous.status) {
      if (gateway !== undefined) yield* deferMcp(gateway.pendingBotCleanup(botId));
      return yield* publicBot(previous);
    }
    const bot = {
      ...previous,
      status,
      authVersion: status === "active" ? previous.authVersion : previous.authVersion + 1,
      updatedAt: BotStore.nextBotUpdatedAt(previous.updatedAt, yield* now),
    };
    yield* commitAndFenceMcp(
      store.transaction(
        Effect.gen(function* () {
          yield* verifyMcp;
          yield* store.update(bot);
          const threadIds: ThreadId[] = [];
          if (status !== "active") {
            yield* jobs.dropWakeups(bot.id, bot.updatedAt);
            yield* automation.clearQueued(
              bot.id,
              status === "paused" ? "bot_paused" : "bot_archived",
            );
            for (const { threadId } of yield* permissionOwners(bot.id)) {
              if (threadId === null) continue;
              yield* store.advancePermissionEpoch(threadId, false);
              threadIds.push(threadId);
            }
          }
          yield* automation.reschedule(bot);
          return threadIds;
        }),
      ),
      (threadIds) => (status === "active" ? undefined : { botId, threadIds }),
    );
    if (status !== "active") {
      yield* reconcileJobHostGrants(bot);
      yield* invalidateThreadAuthority(bot);
      yield* workers.tick(bot);
      yield* automation.reconcile(bot);
    }
    yield* publish(bot);
    return yield* publicBot(bot);
  }, serializedWithMcpCleanup);
  const stopOwnedThread = Effect.fn("BotService.stopOwnedThread")(function* (
    botId: BotId,
    threadId: ThreadId,
    reason = "Bot deleted",
    stopDelegatedTasks = true,
    onlyIfLive = false,
  ) {
    const failure = (cause: unknown) =>
      new Y3BotsError({ code: "conflict", botId, detail: String(cause) });
    const shell = yield* threads.getThreadShell(threadId).pipe(Effect.mapError(failure));
    if (shell === null || shell.deletedAt !== null) return;
    if (onlyIfLive) {
      const { runs, subagents } = yield* orchestrator
        .getThreadRecords(threadId, ["runs", "subagents"], {
          runStatuses: ["queued", ...ThreadManagementService.ACTIVE_RUN_STATUSES],
        })
        .pipe(Effect.mapError(failure));
      if (runs.length === 0 && !subagents.some(({ completedAt }) => completedAt === null)) return;
    }
    const stopCommandId = CommandId.make(`y3-bot-delete-stop:${yield* random.uuidV4()}`);
    const interruptCommands = [stopCommandId];
    const stopped = yield* threads
      .dispatch({
        type: "thread.stop",
        threadId,
        commandId: stopCommandId,
        reason,
        stopDelegatedTasks,
      })
      .pipe(Effect.mapError(failure));
    const requested = new Set(
      stopped.storedEvents.flatMap(({ event }) =>
        event.type === "turn-item.updated" && event.payload.type === "run_interrupt_request"
          ? [event.payload.runId]
          : [],
      ),
    );
    const { runs } = yield* orchestrator
      .getThreadRecords(threadId, ["runs"], {
        runStatuses: ["queued", ...ThreadManagementService.ACTIVE_RUN_STATUSES],
      })
      .pipe(Effect.mapError(failure));
    for (const run of runs) {
      if (run.status !== "queued") continue;
      yield* threads
        .dispatch({
          type: "queued-run.cancel",
          threadId,
          runId: run.id,
          commandId: CommandId.make(`y3-bot-delete-cancel:${run.id}`),
        })
        .pipe(Effect.mapError(failure));
    }
    const active = runs.filter(ThreadManagementService.isActiveRun);
    for (const run of active) {
      if (requested.has(run.id)) continue;
      const commandId = CommandId.make(`y3-bot-delete-interrupt:${yield* random.uuidV4()}`);
      interruptCommands.push(commandId);
      yield* orchestrator
        .dispatch({
          type: "run.interrupt",
          threadId,
          runId: run.id,
          commandId,
          reason,
          holdQueue: true,
          allowAlreadySettled: true,
        })
        .pipe(Effect.mapError(failure));
    }
    for (const run of active) {
      const result = yield* threads
        .waitForThread({ projectId: shell.projectId, threadId, runId: run.id, timeoutMs: 15_000 })
        .pipe(Effect.mapError(failure));
      if (result.timedOut) return yield* failure("Timed out interrupting the Bot run");
    }
    // The terminal event cancels the approval, but the Stop follow-up and checkpoint still write.
    const effects = yield* Effect.forEach(interruptCommands, outbox.listByCommandId).pipe(
      Effect.mapError(failure),
    );
    const settling = effects
      .flat()
      .flatMap(({ id, request }) => (request.type === "provider-turn.interrupt" ? [id] : []));
    for (const runId of new Set([...requested, ...active.map(({ id }) => id)])) {
      if (runId !== null) settling.push(`effect:checkpoint.capture:${runId}`);
    }
    const drained = yield* Effect.forEach(settling, outbox.awaitSettled, { discard: true }).pipe(
      Effect.timeoutOption(15_000),
      Effect.mapError(failure),
    );
    if (Option.isNone(drained)) return yield* failure("Timed out settling the Bot interruption");
  });
  const authorizeProject = Effect.fn("BotService.authorizeProject")(function* ({
    botId,
    projectId,
    confirmed,
  }: BotAuthorizeProjectInput) {
    if (confirmed !== true) return yield* new Y3BotsError({ code: "forbidden", botId });
    const bot = yield* ensurePrivateHome(yield* needBot(botId));
    if (bot.status === "archived")
      return yield* new Y3BotsError({ code: "invalid_transition", botId });
    yield* sessions.requireExternalProject(projectId);
    const at = yield* now;
    const alreadyAuthorized = yield* store.isProjectAuthorized(bot.id, projectId);
    const pins = yield* resolveSkillPins(bot, bot.enabledSkills, {
      projectIds: [projectId],
      includeBacking: false,
      existingPins: yield* store.skillPins(bot.id),
    });
    const newPins = alreadyAuthorized ? [] : pins;
    const authorization = yield* authorizationCommit(
      store.transaction(
        Effect.gen(function* () {
          const authorization = yield* store.authorizeProject(botId, projectId, at);
          if (newPins.length > 0)
            yield* store.saveSkillPins(bot.id, [
              ...(yield* store.skillPins(bot.id)).filter((pin) => pin.projectId !== projectId),
              ...newPins,
            ]);
          return authorization;
        }),
      ),
    );
    yield* publish(bot);
    return authorization;
  }, serialized);
  const projectChats = ({ botId, projectId }: BotProjectAuthorizationInput) =>
    store
      .listChats(botId)
      .pipe(
        Effect.map((chats) =>
          chats.filter((chat) => chat.projectId === projectId && chat.detachedAt === undefined),
        ),
      );
  const affectedProjectThreads = Effect.fnUntraced(function* (
    botId: BotId,
    chats: readonly BotChat[],
  ) {
    const chatIds = new Set(chats.map(({ id }) => id));
    return new Set([
      ...chats.map(({ threadId }) => threadId),
      ...(yield* workerStore.list(botId)).flatMap(({ chatId, workerThreadId }) =>
        chatIds.has(chatId) && workerThreadId !== null ? [workerThreadId] : [],
      ),
    ]);
  });
  const fenceProjectThreads = Effect.fnUntraced(function* (input: BotProjectAuthorizationInput) {
    yield* Effect.forEach(
      yield* affectedProjectThreads(input.botId, yield* projectChats(input)),
      (threadId) => fenceThreadMcp(threadId).pipe(Effect.andThen(retireJobResponses(threadId))),
      { discard: true },
    );
  });
  const projectRevocationPending = (input: BotProjectAuthorization) =>
    store.pendingProjectRevocations.pipe(
      Effect.map((pending) =>
        pending.some(
          ({ botId, projectId, revokedAt }) =>
            botId === input.botId && projectId === input.projectId && revokedAt === input.revokedAt,
        ),
      ),
    );
  const completeProjectRevocation = Effect.fn("BotService.completeProjectRevocation")(function* (
    input: BotProjectAuthorization,
  ) {
    if (!(yield* projectRevocationPending(input))) return;
    const { botId, projectId } = input;
    const current = yield* needBot(botId);
    const chats = yield* projectChats(input);
    const chatIds = new Set(chats.map(({ id }) => id));
    yield* authorizationCommit(
      store.transaction(
        Effect.gen(function* () {
          for (const id of chatIds) {
            yield* store.revokeNativeMessages(id);
            yield* workerStore.revokeChatWorkers(id);
          }
          const pins = yield* store.skillPins(botId);
          if (pins.some((pin) => pin.projectId === projectId))
            yield* store.saveSkillPins(
              botId,
              pins.filter((pin) => pin.projectId !== projectId),
            );
        }),
      ),
    );
    yield* automation.revokeProject(botId, chatIds);
    yield* workers.abortWorkers(current, chatIds);
    for (const id of yield* affectedProjectThreads(botId, chats)) {
      const reason = "Bot project authorization revoked";
      yield* stopOwnedThread(botId, id, reason, false);
      yield* awaitDeletionEffects(botId, id);
      if (!chats.some((chat) => chat.threadId === id && chat.kind === "assigned"))
        yield* forgetProviderSessions(botId, id, true, reason);
    }
    const authorityChanges = yield* assignments.detachForDelete(
      botId,
      store.finishProjectRevocation(botId, projectId),
      projectId,
    );
    if (authorityChanges.length > 0) yield* publishIndexDelta([], [], { authorityChanges });
    yield* publish(current);
  });
  const revokeProjectAuthorization = Effect.fn("BotService.revokeProjectAuthorization")(function* (
    input: BotProjectAuthorizationInput,
  ) {
    const revoked = yield* serializedWithMcpCleanup(
      Effect.gen(function* () {
        const bot = yield* ensurePrivateHome(yield* needBot(input.botId));
        const at = BotStore.nextBotUpdatedAt(bot.updatedAt, yield* now);
        const revoked = yield* commitAndFenceMcp(
          store.revokeProject(input.botId, input.projectId, at),
          () => input,
        );
        if (yield* projectRevocationPending(revoked)) yield* fenceProjectThreads(input);
        const current = yield* needBot(input.botId);
        yield* reconcileJobHostGrants(current);
        yield* publish(current);
        return revoked;
      }),
    );
    yield* serialized(completeProjectRevocation(revoked));
    return revoked;
  });
  const getDeletionReport = Effect.fn("BotService.getDeletionReport")(function* ({
    jobId,
  }: {
    jobId: string;
  }) {
    const [report] = yield* store.listDeletionReports({ jobId });
    if (report === undefined) return yield* new Y3BotsError({ code: "not_found" });
    return report;
  });
  const deletion = yield* BotDeletionReclaimer.make;
  const deletionFailure = (botId: BotId, detail: string) =>
    new Y3BotsError({ code: "conflict", botId, detail });
  const awaitDeletionEffects = Effect.fn("BotService.awaitDeletionEffects")(function* (
    botId: BotId,
    threadId: ThreadId,
  ) {
    const pending = yield* sql<{ id: string }>`SELECT effect_id AS id
      FROM orchestration_v2_effect_outbox WHERE thread_id = ${threadId} AND status IN ('pending', 'running')
        AND effect_type NOT IN ('scheduled-tasks.cleanup', 'terminal.cleanup', 'preview.cleanup',
          'attachment.cleanup', 'thread-content.purge', 'provider-session.detach', 'thread-title.generate')`.pipe(
      Effect.mapError(() => deletionFailure(botId, "Could not read queued thread effects")),
    );
    const drained = yield* Effect.forEach(pending, ({ id }) => outbox.awaitSettled(id), {
      discard: true,
    }).pipe(
      Effect.timeoutOption(15_000),
      Effect.mapError(() => deletionFailure(botId, "Could not settle queued thread effects")),
    );
    if (Option.isNone(drained))
      return yield* deletionFailure(botId, "Timed out draining thread effects");
  });
  const deleteOwnedThread = Effect.fn("BotService.deleteOwnedThread")(function* (
    botId: BotId,
    threadId: ThreadId,
  ) {
    yield* orchestrator
      .withThreadAuthorityLocks(
        [threadId],
        Effect.gen(function* () {
          const shell = yield* threads.getThreadShell(threadId);
          if (shell === null || shell.deletedAt !== null) return;
          const command = {
            type: "thread.delete",
            threadId,
            commandId: CommandId.make(`y3-bot-delete-thread:${threadId}`),
          } as const;
          const thread = yield* projection.getThreadRecords(
            threadId,
            [
              "runs",
              "attempts",
              "nodes",
              "providerTurns",
              "runtimeRequests",
              "subagents",
              "providerSessions",
              "providerThreads",
            ],
            { recentCommandRuns: { keepRunIds: [] }, runtimeRequestStatuses: ["pending"] },
          );
          const at = yield* DateTime.now;
          const plan = yield* planThreadDeletion({
            command,
            projection: thread,
            now: at,
            idAllocator,
            attachmentIds: yield* projection.getThreadAttachmentIds(threadId),
          });
          const committed = yield* eventSink.commitCommand({
            commandId: command.commandId,
            commandType: command.type,
            threadId,
            acceptedAt: at,
            events: plan.events,
            effects: plan.effects,
          });
          if (committed.receipt.status !== "accepted")
            return yield* Effect.fail("Thread deletion was rejected");
        }),
      )
      .pipe(Effect.mapError((cause) => deletionFailure(botId, String(cause))));
  });
  const forgetProviderSessions = Effect.fn("BotService.forgetProviderSessions")(function* (
    botId: BotId,
    threadId: ThreadId,
    owned: boolean,
    reason = "Bot deleted",
  ) {
    const failure = (cause: unknown) => deletionFailure(botId, String(cause));
    const shell = yield* threads.getThreadShell(threadId).pipe(Effect.mapError(failure));
    if (shell === null || shell.deletedAt !== null) return;
    const records = yield* projection
      .getThreadRecords(threadId, ["providerSessions"])
      .pipe(Effect.mapError(failure));
    for (const session of records.providerSessions) {
      if (session.status === "stopped") continue;
      yield* providerSessions
        .detach({ threadId, providerSessionId: session.id, revokeMcpCredential: true })
        .pipe(Effect.mapError(failure));
      if (!owned) continue;
      // Releasing the last attachment can already remove the session from this thread.
      const remaining = yield* projection
        .getThreadRecords(threadId, ["providerSessions"])
        .pipe(Effect.mapError(failure));
      if (!remaining.providerSessions.some(({ id }) => id === session.id)) continue;
      yield* orchestrator
        .dispatch({
          type: "provider-session.detach",
          threadId,
          providerSessionId: session.id,
          commandId: CommandId.make(`y3-bot-detach:${yield* random.uuidV4()}`),
          reason,
        })
        .pipe(Effect.mapError(failure));
    }
  });
  const stopDeletionExecution = Effect.fn("BotService.stopDeletionExecution")(function* (
    snapshot: BotStore.DeletionSnapshot,
    didDetach: (changes: NonNullable<BotIndexDelta["authorityChanges"]>) => void,
  ) {
    const { bot, ownedThreads, assignedThreads } = snapshot;
    yield* avatars.abortBotGeneration(bot.id);
    const at = yield* now;
    yield* authorizationCommit(
      store.transaction(
        Effect.gen(function* () {
          for (const { projectId } of yield* store.projectAuthorizations(bot.id)) {
            yield* store.revokeProject(bot.id, projectId, at);
          }
          for (const chat of yield* store.listChats(bot.id)) {
            yield* store.revokeNativeMessages(chat.id);
            yield* workerStore.revokeChatWorkers(chat.id);
          }
          for (const entry of yield* runStore.listAutomations(bot.id)) {
            if (entry.enabled || entry.nextRunAt !== null)
              yield* runStore.saveAutomation({
                ...entry,
                enabled: false,
                nextRunAt: null,
                updatedAt: at,
              });
          }
        }),
      ),
    );
    yield* automation.clearQueued(bot.id, "bot_archived");
    yield* workers.abortWorkers(bot);
    const attached = new Set(
      (yield* store.listChats(bot.id))
        .filter(({ kind, detachedAt }) => kind === "assigned" && detachedAt === undefined)
        .map(({ threadId }) => threadId),
    );
    for (const threadId of [...ownedThreads, ...assignedThreads.filter((id) => attached.has(id))]) {
      yield* stopOwnedThread(bot.id, threadId, "Bot deleted", false);
      yield* awaitDeletionEffects(bot.id, threadId);
      yield* forgetProviderSessions(bot.id, threadId, !attached.has(threadId));
    }
    didDetach(yield* assignments.detachForDelete(bot.id, Effect.void));
    for (const threadId of ownedThreads) {
      yield* terminals
        .close({ threadId, deleteHistory: true })
        .pipe(Effect.mapError((cause) => deletionFailure(bot.id, String(cause))));
    }
  });
  const reclaimDeletedThreads = Effect.fn("BotService.reclaimDeletedThreads")(function* ({
    bot,
    ownedThreads,
  }: BotStore.DeletionSnapshot) {
    for (const threadId of ownedThreads) yield* deleteOwnedThread(bot.id, threadId);
    yield* store.sealDeletionThreads(bot.id);
  });
  const resumeDeletion = Effect.fn("BotService.resumeDeletion")(function* (
    report: BotDeletionReport,
  ) {
    let authorityChanges: BotIndexDelta["authorityChanges"];
    const result = yield* deletion.resume(
      report,
      (snapshot) =>
        stopDeletionExecution(snapshot, (changes) => {
          if (changes.length > 0) authorityChanges = changes;
        }),
      reclaimDeletedThreads,
      (id, backingProjectId) =>
        publishIndexDelta([], [id], {
          ...(authorityChanges === undefined ? {} : { authorityChanges }),
          ...(backingProjectId === undefined
            ? {}
            : { deletedBackingProjectIds: [backingProjectId] }),
        }),
    );
    if (result.status === "failed")
      yield* publishIndexDelta(
        [],
        [report.botId],
        authorityChanges === undefined ? undefined : { authorityChanges },
      );
    return result;
  });
  const fenceDeletionMcp = Effect.fnUntraced(function* (report: BotDeletionReport) {
    if (gateway === undefined || report.status === "completed") return;
    yield* deferMcp(gateway.fenceBotRoutes(report.botId));
    const { ownedThreads, assignedThreads } = yield* store.deletionSnapshot(report.jobId);
    const attached = new Set(
      (yield* store.listChats(report.botId))
        .filter(({ kind, detachedAt }) => kind === "assigned" && detachedAt === undefined)
        .map(({ threadId }) => threadId),
    );
    yield* Effect.forEach(
      [...ownedThreads, ...assignedThreads.filter((id) => attached.has(id))],
      fenceThreadMcp,
      { discard: true },
    );
  });
  const resumeFencedDeletion = (report: BotDeletionReport) =>
    serialized(
      Effect.gen(function* () {
        const [latest] = yield* store.listDeletionReports({ botId: report.botId });
        return yield* resumeDeletion(latest ?? report);
      }),
    );
  const remove = Effect.fn("BotService.delete")(function* (input: BotDeleteInput) {
    const report = yield* serializedWithMcpCleanup(
      Effect.gen(function* () {
        const [existing] = yield* store.listDeletionReports({ botId: input.botId });
        if (existing !== undefined) {
          yield* fenceDeletionMcp(existing);
          return existing;
        }
        const bot = yield* needBot(input.botId);
        if ((yield* chatDeletions.pending).some((job) => job.botId === bot.id))
          return yield* deletionFailure(bot.id, "Finish permanent deletion of the Job Chat first.");
        if (bot.name !== input.confirmName)
          return yield* new Y3BotsError({ code: "confirmation_mismatch", botId: bot.id });
        for (const grant of yield* hostGrants.listActive(bot.id)) {
          const chat = yield* store.findChat(bot.id, grant.chat_id);
          if (
            chat !== undefined &&
            (yield* closeJobHostGrant(chat, "cancelled", true))?.state === "revoking"
          ) {
            yield* publish(bot, true);
            return yield* homeBoundaryError(bot.id);
          }
        }
        const report = yield* memory.withMutations(() =>
          commitAndFenceMcp(deletion.start(bot), () => ({ botId: bot.id })),
        );
        yield* fenceDeletionMcp(report);
        return report;
      }),
    );
    return { botId: input.botId, report: yield* resumeFencedDeletion(report) };
  });
  yield* forkParked(
    Effect.gen(function* () {
      for (const report of yield* store.pendingDeletionReports) {
        yield* serializedWithMcpCleanup(fenceDeletionMcp(report));
        yield* resumeFencedDeletion(report);
      }
    }).pipe(
      Effect.catch((cause) => Effect.logWarning("Could not resume Bot deletion jobs", { cause })),
    ),
  );
  const createChat = Effect.fn("BotService.createChat")(function* (input: BotCreateChatInput) {
    const bot = yield* ensurePrivateHome(yield* needBot(input.botId));
    if (bot.status !== "active")
      return yield* new Y3BotsError({ code: "invalid_transition", botId: bot.id });
    const projectId = input.projectId ?? bot.backingProjectId;
    if (projectId === undefined)
      return yield* new Y3BotsError({ code: "unavailable", botId: bot.id });
    const chat = yield* sessions.launch({
      bot,
      ...(input.title === undefined ? {} : { title: input.title }),
      kind: "job",
      projectId,
      ...(input.modelSelection === undefined ? {} : { modelSelection: input.modelSelection }),
      ...(input.permissionCeiling === undefined
        ? {}
        : { permissionCeiling: input.permissionCeiling }),
    });
    yield* store.insertChat(chat);
    yield* publish(bot);
    return chat;
  }, serialized);
  const needJob = Effect.fn("BotService.needJob")(function* (input: BotChatIdInput) {
    const chat = yield* needChat(input);
    if (chat.kind !== "job")
      return yield* new Y3BotsError({
        code: "invalid_transition",
        botId: input.botId,
        detail: "Only Job Chats support this action.",
      });
    if ((yield* store.deletedThreadOwner(chat.threadId)) !== undefined)
      return yield* new Y3BotsError({ code: "deleted", botId: input.botId });
    return chat;
  });
  const renameChat = Effect.fn("BotService.renameChat")(function* (input: BotRenameChatInput) {
    const bot = yield* needBot(input.botId);
    const chat = yield* needJob(input);
    const title = input.title.trim().replace(/\s+/gu, " ");
    if (title.length === 0 || title.length > 200)
      return yield* new Y3BotsError({ code: "invalid_input", botId: bot.id });
    const key =
      input.clientRequestId ??
      (yield* fingerprint([
        title,
        yield* eventSink
          .latestSequence({ threadId: chat.threadId })
          .pipe(
            Effect.mapError(
              (cause) =>
                new Y3BotsError({ code: "internal", botId: bot.id, detail: String(cause) }),
            ),
          ),
      ]));
    yield* threads
      .dispatch({
        type: "thread.metadata.update",
        threadId: chat.threadId,
        title,
        commandId: CommandId.make(`y3-bot-rename:${chat.id}:${key}`),
      })
      .pipe(
        Effect.mapError(
          (cause) => new Y3BotsError({ code: "conflict", botId: bot.id, detail: String(cause) }),
        ),
      );
    yield* publish(bot);
    return yield* chatWithTitle(chat);
  }, serialized);
  const jobOwnedThreads = Effect.fn("BotService.jobOwnedThreads")(function* (chat: BotChat) {
    const ids = yield* chatDeletions.ownedThreads(chat);
    if (!ids.includes(chat.threadId))
      return yield* deletionFailure(chat.botId, "Job Chat ownership could not be verified.");
    return ids;
  });
  const stopJobExecution = Effect.fn("BotService.stopJobExecution")(function* (
    bot: BotRecord,
    chat: BotChat,
    reason: string,
    ownedThreads?: readonly ThreadId[],
  ) {
    const ids = ownedThreads ?? (yield* jobOwnedThreads(chat));
    yield* workers.abortWorkers(bot, new Set([chat.id]));
    for (const id of ids) {
      yield* stopOwnedThread(bot.id, id, reason, true, true);
    }
    yield* automation.stopChatRuns(bot, chat.id);
    for (const row of yield* workerStore.list(bot.id)) {
      if (row.chatId === chat.id) yield* workers.sync(bot, row);
    }
  });
  const fenceJob = Effect.fn("BotService.fenceJob")(function* (
    bot: BotRecord,
    chat: BotStore.StoredBotChat,
    detach: boolean,
  ) {
    const updatedAt = yield* now;
    const updated = {
      ...chat,
      status: "archived" as const,
      archivedAt: chat.archivedAt ?? updatedAt,
      updatedAt,
    };
    yield* store.updateChat(updated);
    yield* store.revokeNativeMessages(chat.id);
    yield* workerStore.revokeChatWorkers(chat.id);
    yield* automation.pauseChatAutomations(bot.id, chat.id, detach);
    return updated;
  });
  const drainJob = Effect.fn("BotService.drainJob")(function* (
    bot: BotRecord,
    chat: BotStore.StoredBotChat,
  ) {
    const reason = chat.status === "archived" ? "Job Chat archived" : `Job Chat ${chat.jobControl}`;
    const ids = yield* jobOwnedThreads(chat);
    for (const id of ids) yield* fenceThreadCredential(id);
    yield* stopJobExecution(bot, chat, reason, ids);
    const grant = yield* hostGrants.active(chat.id);
    if (grant?.state === "revoking" || grant?.teardown_unconfirmed)
      return yield* deletionFailure(bot.id, "Could not confirm Job Host teardown.");
    const reclaimWorkers = chat.status !== "archived" || (chat.jobControl ?? "open") !== "open";
    // Archive alone preserves Worker checkouts, but must still confirm any recorded Codey exit.
    const teardownIds = reclaimWorkers
      ? ids
      : yield* Effect.filter(ids, (id) => Effect.map(bridge.codeyProcess(id), Boolean));
    for (const id of teardownIds) yield* awaitDeletionEffects(bot.id, id);
    // Probe every owned group even when a sibling group is still alive.
    const confirmations = yield* Effect.forEach(teardownIds, (id) =>
      providerSessions.recreateBotSession(id, { retry: true }).pipe(Effect.result),
    );
    const unconfirmed = confirmations.find((result) => result._tag === "Failure");
    if (unconfirmed !== undefined)
      return yield* deletionFailure(bot.id, String(unconfirmed.failure));
    for (const id of reclaimWorkers ? ids : []) {
      yield* forgetProviderSessions(bot.id, id, true, reason);
      if (id !== chat.threadId) {
        yield* terminals
          .close({ threadId: id, deleteHistory: false })
          .pipe(Effect.mapError((cause) => deletionFailure(bot.id, String(cause))));
      }
      yield* awaitDeletionEffects(bot.id, id);
    }
    for (const candidate of reclaimWorkers ? yield* chatDeletions.worktrees(chat) : []) {
      if (
        candidate.threadId === null ||
        candidate.threadId === chat.threadId ||
        !ids.includes(candidate.threadId)
      )
        continue;
      const retained = yield* deletion.reclaimJobWorktree(
        { bot, ownedThreads: [candidate.threadId] },
        candidate,
        "temporary_worker",
      );
      if (retained?.reasons.includes("inspection_incomplete"))
        return yield* deletionFailure(bot.id, "Could not confirm Worker worktree cleanup.");
      if (retained === null) {
        yield* sql`DELETE FROM y3_bot_owned_worktrees WHERE bot_id = ${bot.id} AND chat_id = ${chat.id}
          AND thread_id = ${candidate.threadId} AND worktree_path = ${candidate.path}`.pipe(
          Effect.mapError((cause) => deletionFailure(bot.id, String(cause))),
        );
      } else
        yield* Effect.logWarning("Preserved Bot Worker worktree", {
          botId: bot.id,
          chatId: chat.id,
          reasons: retained.reasons,
        });
    }
    yield* sql`UPDATE y3_bot_chats SET job_drain_pending = 0, updated_at = ${yield* now}
      WHERE bot_id = ${bot.id} AND id = ${chat.id} AND job_control_generation = ${chat.jobControlGeneration ?? 0}`.pipe(
      Effect.mapError((cause) => deletionFailure(bot.id, String(cause))),
    );
  });
  const warnedJobDrains = yield* Cache.make({
    capacity: 1024,
    timeToLive: "1 minute",
    lookup: (_key: string) => Effect.void,
  });
  const tryDrainJob = Effect.fn("BotService.tryDrainJob")(function* (
    bot: BotRecord,
    chat: BotStore.StoredBotChat,
  ) {
    const key = `${chat.id}:${chat.jobControlGeneration ?? 0}`;
    const result = yield* drainJob(bot, chat).pipe(Effect.result);
    if (result._tag === "Success") {
      yield* Cache.invalidate(warnedJobDrains, key);
      return true;
    }
    if (!(yield* Cache.has(warnedJobDrains, key))) {
      yield* Cache.set(warnedJobDrains, key, undefined);
      yield* Effect.logWarning("Bot Job teardown is not confirmed", {
        botId: bot.id,
        chatId: chat.id,
        cause: result.failure,
      });
    }
    return false;
  });
  const reconcileJobDrains = Effect.fn("BotService.reconcileJobDrains")(function* (bot: BotRecord) {
    let changed = false;
    for (const chat of yield* store.pendingJobDrains(bot.id)) {
      if ((yield* store.deletedThreadOwner(chat.threadId)) === undefined)
        changed = (yield* tryDrainJob(bot, chat)) || changed;
    }
    return changed;
  });
  type JobAction = "pause" | "resume" | "cancel" | "reopen" | "archive";
  type JobControl = typeof BotJobControlInput.Type & {
    readonly text?: string;
    readonly idempotencyKey?: BotClientRequestId;
  };
  const controlJob = Effect.fn("BotService.controlJob")(function* (
    input: JobControl,
    action: JobAction,
    callerCeiling?: BotChat["permissionCeiling"],
    origin?: BotJobStore.HomeOrigin,
  ) {
    const { botId, chatId, idempotencyKey: key, expectedGeneration } = input;
    const bot = yield* needBot(botId);
    const previous = yield* needJob(input);
    const control = previous.jobControl ?? "open";
    const generation = previous.jobControlGeneration ?? 0;
    const text = input.text?.trim();
    if (action === "resume" ? !text : text !== undefined)
      return yield* new Y3BotsError({ code: "invalid_input", botId });
    const hash =
      key === undefined
        ? undefined
        : yield* fingerprint(["control", action, chatId, expectedGeneration ?? null, text ?? null]);
    if (key !== undefined) {
      if ((yield* jobs.receipt(botId, key)) !== undefined)
        return yield* coordinatorError("idempotency_conflict");
      const receipt = yield* jobs.controlReceipt(botId, key);
      if (receipt !== undefined) {
        if (receipt.fingerprint !== hash) return yield* coordinatorError("idempotency_conflict");
        if (previous.jobDrainPending && generation === receipt.generation) {
          yield* tryDrainJob(bot, previous);
          yield* publish(bot);
        }
        return { bot, chat: yield* needJob(input) };
      }
    }
    if (expectedGeneration !== undefined && expectedGeneration !== generation)
      return yield* new Y3BotsError({
        code: "conflict",
        botId,
        detail: "The Job Chat control generation changed.",
      });
    const opening = action === "resume" || action === "reopen";
    const invalid = new Y3BotsError({ code: "invalid_transition", botId });
    if (opening) {
      const grant = yield* hostGrants.active(previous.id);
      if (
        bot.status !== "active" ||
        previous.jobDrainPending ||
        grant?.state === "revoking" ||
        grant?.teardown_unconfirmed
      )
        return yield* invalid;
      if (
        action === "resume"
          ? previous.status !== "active" || control !== "paused"
          : previous.status !== "archived" && control !== "cancelled"
      )
        return yield* invalid;
      yield* bridge.assertChatScope(bot, previous);
    } else if (
      action !== "archive" &&
      (previous.status !== "active" || (action === "pause" && control === "cancelled"))
    ) {
      return yield* invalid;
    }
    const state: BotJobControlState = opening
      ? "open"
      : action === "pause"
        ? "paused"
        : action === "cancel"
          ? "cancelled"
          : control;
    const status = action === "archive" ? "archived" : "active";
    const unchanged = previous.status === status && state === control && !opening;
    if (unchanged) {
      if (previous.jobDrainPending) {
        yield* tryDrainJob(bot, previous);
        yield* publish(bot);
      }
      if (key !== undefined && hash !== undefined)
        yield* jobs.saveControlReceipt(botId, key, hash, generation);
      return { bot, chat: yield* needJob(input) };
    }
    if (action === "reopen" && previous.status === "archived" && generation === 0)
      yield* stopJobExecution(bot, previous, "Job Chat archived");
    const at = yield* now;
    const updated = {
      ...previous,
      jobControl: state,
      jobControlGeneration: generation + 1,
      jobDrainPending: !opening,
      status,
      updatedAt: at,
      archivedAt: status === "archived" ? at : null,
    } as const;
    yield* authorizationCommit(
      store.transaction(
        Effect.gen(function* () {
          yield* sql`UPDATE y3_bot_chats SET job_control = ${state}, job_control_generation = ${generation + 1},
        job_drain_pending = ${opening ? 0 : 1}, status = ${status}, updated_at = ${at}, archived_at = ${updated.archivedAt},
        revocation_generation = revocation_generation + ${opening ? 0 : 1} WHERE bot_id = ${botId} AND id = ${chatId}`.pipe(
            Effect.mapError((cause) => deletionFailure(botId, String(cause))),
          );
          if (!opening) {
            yield* store.revokeNativeMessages(chatId);
            yield* workerStore.revokeChatWorkers(chatId);
            for (const id of yield* jobOwnedThreads(previous))
              yield* store.advancePermissionEpoch(id, false);
            yield* automation.pauseChatAutomations(botId, chatId, false);
            if (action === "archive" || action === "cancel")
              yield* jobs.dropWakeups(botId, at, chatId);
          }
          if (action === "resume" && text !== undefined)
            yield* automation.queueCoordinatorRun(bot, updated, {
              text,
              callerCeiling: callerCeiling ?? bot.permissionCeiling,
              ...(origin === undefined ? {} : { origin }),
              allowReadOnly: callerCeiling === undefined,
            });
          if (key !== undefined && hash !== undefined)
            yield* jobs.saveControlReceipt(botId, key, hash, generation + 1);
        }),
      ),
    );
    if (!opening) {
      yield* closeJobHostGrant(updated, "cancelled");
      yield* tryDrainJob(bot, updated);
    }
    if (action === "resume") yield* automation.reconcile(bot);
    yield* publish(bot);
    return { bot, chat: yield* needJob(input) };
  });
  const setChatStatus = Effect.fn("BotService.setChatStatus")(function* (
    input: BotChatIdInput,
    status: "active" | "archived",
  ) {
    if (status === "active") {
      const previous = yield* needJob(input);
      if (previous.status === "active") return yield* chatWithTitle(previous);
    }
    const { chat } = yield* controlJob(input, status === "active" ? "reopen" : "archive");
    return yield* chatWithTitle(chat);
  });
  const jobImpactState = Effect.fn("BotService.jobImpactState")(function* (
    bot: BotRecord,
    chat: BotStore.StoredBotChat,
  ) {
    const ownedThreads = yield* jobOwnedThreads(chat);
    const worktrees = [...(yield* chatDeletions.worktrees(chat))];
    const records = yield* Effect.forEach(ownedThreads, (threadId) =>
      projection
        .getThreadRecords(threadId, ["runs"], {
          runStatuses: ["queued", ...ThreadManagementService.ACTIVE_RUN_STATUSES],
        })
        .pipe(Effect.option),
    );
    for (const entry of records) {
      if (Option.isNone(entry)) continue;
      const { id, projectId, worktreePath } = entry.value.thread;
      if (worktreePath !== null && !worktrees.some((candidate) => candidate.path === worktreePath))
        worktrees.push({ threadId: id, projectId, path: worktreePath, identity: null });
    }
    worktrees.sort((left, right) => left.path.localeCompare(right.path));
    const native = records.flatMap((entry) =>
      Option.isSome(entry) ? entry.value.runs.map(({ id, status }) => ({ id, status })) : [],
    );
    const tracked = (yield* runStore.listRuns(bot.id, true)).filter(
      (run) => run.chatId === chat.id && run.workerId === undefined,
    );
    const workers = (yield* workerStore.list(bot.id)).filter((worker) => worker.chatId === chat.id);
    const automations = (yield* runStore.listAutomations(bot.id)).filter(
      (entry) => entry.destination.type === "job_chat" && entry.destination.jobChatId === chat.id,
    );
    const avatarAssets = yield* chatDeletions.assets(chat);
    const stamp = yield* fingerprint({
      chat,
      bot: bot.authVersion,
      ownedThreads,
      worktrees,
      native,
      tracked,
      workers,
      automations,
      avatarAssets,
    });
    return { ownedThreads, worktrees, native, tracked, workers, automations, avatarAssets, stamp };
  });
  const inspectJobImpact = Effect.fn("BotService.inspectJobImpact")(function* (
    bot: BotRecord,
    chat: BotStore.StoredBotChat,
  ) {
    const state = yield* jobImpactState(bot, chat);
    const worktrees = yield* Effect.forEach(state.worktrees, (candidate) =>
      deletion.inspectJobWorktree({ bot, ownedThreads: state.ownedThreads }, candidate),
    );
    const unstarted = state.tracked.filter((run) => run.status === "queued");
    const preview: BotChatDeletePreview = {
      botId: bot.id,
      chatId: chat.id,
      disposition: "deletable",
      impactVersion: yield* fingerprint([state.stamp, worktrees]),
      activeRuns: state.native.filter(({ status }) => status !== "queued").length,
      queuedMessages:
        state.native.filter(({ status }) => status === "queued").length + unstarted.length,
      workers: state.workers.length,
      automations: state.automations.length,
      worktrees,
    };
    return { state, preview };
  });
  const previewDeleteChat = Effect.fn("BotService.previewDeleteChat")(function* (
    input: BotChatIdInput,
  ) {
    const bot = yield* needBot(input.botId);
    const chat = yield* needChat(input);
    if (chat.kind !== "job")
      return {
        ...input,
        disposition:
          chat.kind === "home" ? ("home_protected" as const) : ("assigned_unassign_only" as const),
        impactVersion: yield* fingerprint([chat.id, chat.kind]),
        activeRuns: 0,
        queuedMessages: 0,
        workers: 0,
        automations: 0,
        worktrees: [],
      };
    yield* needJob(input);
    return (yield* inspectJobImpact(bot, chat)).preview;
  }, serialized);
  type ChatDeletionJob = NonNullable<Effect.Success<ReturnType<typeof chatDeletions.find>>>;
  const chatDeletionReport = ({
    snapshot: _snapshot,
    clientRequestId: _request,
    ...report
  }: ChatDeletionJob) => report;
  const publishChatDeletion = (bot: BotRecord) =>
    publish(bot).pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning("Could not publish Job Chat deletion update", { botId: bot.id, cause }),
      ),
    );
  const resumeChatDeletion = Effect.fn("BotService.resumeChatDeletion")(function* (
    job: ChatDeletionJob,
  ) {
    let report: BotChatDeletionReport = chatDeletionReport(job);
    if (report.status === "completed") return report;
    const { snapshot, botId, chatId } = job;
    report = { ...report, status: "running", lastError: null, updatedAt: yield* now };
    const step = Effect.fnUntraced(function* (
      name: string,
      action: Effect.Effect<unknown, Y3BotsError>,
    ) {
      if (report.completedSteps.includes(name)) return;
      yield* action;
      report = {
        ...report,
        completedSteps: [...report.completedSteps, name],
        updatedAt: yield* now,
      };
      yield* chatDeletions.update(report);
    });
    const result = yield* Effect.gen(function* () {
      yield* chatDeletions.update(report);
      const bot = yield* needBot(botId);
      const chat = yield* needChat({ botId, chatId });
      if (chat.kind !== "job" || chat.threadId !== snapshot.threadId || snapshot.bot.id !== botId)
        return yield* deletionFailure(
          botId,
          "The deletion snapshot no longer matches the Job Chat.",
        );
      yield* step(
        "execution_detached",
        Effect.gen(function* () {
          yield* workers.abortWorkers(bot, new Set([chatId]));
          for (const threadId of snapshot.ownedThreads) {
            yield* stopOwnedThread(botId, threadId, "Job Chat deleted", false);
            yield* awaitDeletionEffects(botId, threadId);
            yield* forgetProviderSessions(botId, threadId, true, "Job Chat deleted");
            yield* terminals
              .close({ threadId, deleteHistory: true })
              .pipe(Effect.mapError((cause) => deletionFailure(botId, String(cause))));
          }
          yield* automation.stopChatRuns(bot, chatId);
        }),
      );
      yield* step(
        "worktrees_inspected",
        Effect.gen(function* () {
          for (const candidate of snapshot.ownedWorktrees) {
            if (report.preservedWorktrees.some(({ path }) => path === candidate.path)) continue;
            const preserved = snapshot.approvedWorktrees?.includes(candidate.path)
              ? yield* deletion.reclaimJobWorktree(snapshot, candidate)
              : { path: candidate.path, reasons: ["confirmation_unverified"] };
            if (preserved !== null) {
              report = {
                ...report,
                preservedWorktrees: [...report.preservedWorktrees, preserved],
                updatedAt: yield* now,
              };
              yield* chatDeletions.update(report);
            }
          }
        }),
      );
      yield* step("proposals_reclaimed", chatDeletions.purgeProposals(report, snapshot));
      yield* step(
        "candidate_files_reclaimed",
        Effect.forEach(
          snapshot.avatarAssets,
          (asset) => deletion.removeJobAsset(botId, asset, snapshot.avatarDirectoryIdentity),
          { discard: true },
        ),
      );
      yield* step(
        "threads_deleted",
        Effect.forEach(snapshot.ownedThreads, (id) => deleteOwnedThread(botId, id), {
          discard: true,
        }),
      );
      const completed = {
        ...report,
        status: "completed" as const,
        completedSteps: [...report.completedSteps, "chat_deleted"],
        updatedAt: yield* now,
      };
      yield* store.transaction(
        Effect.gen(function* () {
          yield* chatDeletions.purgeChat(completed);
          yield* chatDeletions.update(completed);
        }),
      );
      return { report: completed, bot };
    }).pipe(
      Effect.catch((cause) =>
        Effect.gen(function* () {
          const failed = {
            ...report,
            status: "failed" as const,
            lastError: cause.detail ?? cause.message,
            updatedAt: yield* now,
          };
          yield* chatDeletions.update(failed);
          return { report: failed };
        }),
      ),
    );
    if ("bot" in result) yield* publishChatDeletion(result.bot);
    return result.report;
  });
  const resumeFencedChatDeletion = (job: ChatDeletionJob) =>
    serializedWithMcpCleanup(
      Effect.gen(function* () {
        const latest = (yield* chatDeletions.find(job.botId, job.chatId, job.deletionId)) ?? job;
        if (latest.status === "completed") return chatDeletionReport(latest);
        for (const threadId of latest.snapshot.ownedThreads) yield* fenceThreadMcp(threadId);
        return yield* resumeChatDeletion(latest);
      }),
    );
  const deleteChat = Effect.fn("BotService.deleteChat")(function* (input: BotDeleteChatInput) {
    const job = yield* serializedWithMcpCleanup(
      Effect.gen(function* () {
        const existing = yield* chatDeletions.find(input.botId, input.chatId);
        if (existing !== undefined) {
          if (existing.clientRequestId !== input.clientRequestId)
            return yield* deletionFailure(
              input.botId,
              "A deletion request already exists for this Job Chat.",
            );
          return existing;
        }
        const bot = yield* needBot(input.botId);
        const chat = yield* needJob(input);
        const grant = yield* hostGrants.active(chat.id);
        if (grant !== undefined) {
          const { preview } = yield* inspectJobImpact(bot, chat);
          if (preview.impactVersion !== input.impactVersion)
            return yield* new Y3BotsError({ code: "impact_changed", botId: bot.id });
          if ((yield* closeJobHostGrant(chat, "cancelled", true))?.state === "revoking") {
            yield* publish(bot, true);
            return yield* homeBoundaryError(bot.id);
          }
        }
        const ids = yield* jobOwnedThreads(chat);
        const impactChanged = () =>
          new Y3BotsError({
            code: "impact_changed",
            botId: bot.id,
            detail: "Refresh the Job Chat deletion preview.",
          });
        const job = yield* orchestrator.withThreadAuthorityLocks(
          ids,
          Effect.gen(function* () {
            const { state, preview } = yield* inspectJobImpact(bot, chat);
            if (
              preview.impactVersion !== input.impactVersion ||
              state.ownedThreads.some((id) => !ids.includes(id))
            )
              return yield* impactChanged();
            const job: ChatDeletionJob = {
              deletionId: yield* random.uuidV4(),
              botId: bot.id,
              chatId: chat.id,
              clientRequestId: input.clientRequestId,
              status: "running",
              preservedWorktrees: preview.worktrees.flatMap(({ disposition, ...worktree }) =>
                disposition === "reclaimable" ? [] : [worktree],
              ),
              completedSteps: ["fenced"],
              lastError: null,
              updatedAt: yield* now,
              snapshot: {
                bot,
                threadId: chat.threadId,
                ownedThreads: state.ownedThreads,
                ownedWorktrees: state.worktrees,
                approvedWorktrees: preview.worktrees.flatMap(({ path, disposition }) =>
                  disposition === "reclaimable" ? [path] : [],
                ),
                avatarAssets: state.avatarAssets,
                avatarDirectoryIdentity: yield* deletion.avatarDirectoryIdentity,
              },
            };
            yield* authorizationCommit(
              store.transaction(
                Effect.gen(function* () {
                  if ((yield* jobImpactState(bot, chat)).stamp !== state.stamp)
                    return yield* impactChanged();
                  yield* chatDeletions.start(job);
                  yield* fenceJob(bot, chat, true);
                }),
              ),
            );
            return job;
          }),
        );
        for (const threadId of job.snapshot.ownedThreads) yield* fenceThreadMcp(threadId);
        yield* publishChatDeletion(bot);
        return job;
      }),
    );
    return yield* resumeFencedChatDeletion(job);
  });
  const getChatDeletionReport = Effect.fn("BotService.getChatDeletionReport")(function* (
    input: BotGetChatDeletionReportInput,
  ) {
    const job = yield* chatDeletions.find(input.botId, input.chatId, input.deletionId);
    return job === undefined ? null : chatDeletionReport(job);
  });
  yield* forkParked(
    Effect.gen(function* () {
      for (const job of yield* chatDeletions.pending) {
        yield* resumeFencedChatDeletion(job).pipe(
          Effect.catch((cause) =>
            Effect.logWarning("Could not resume Job Chat deletion", { cause }),
          ),
        );
      }
    }).pipe(
      Effect.catch((cause) =>
        Effect.logWarning("Could not read pending Job Chat deletions", { cause }),
      ),
    ),
  );
  const markChatRead = Effect.fn("BotService.markChatRead")(function* (
    input: BotMarkChatReadInput,
  ) {
    const bot = yield* needBot(input.botId);
    const chat = yield* needChat(input);
    const readThrough = DateTime.formatIso(
      DateTime.makeUnsafe(Math.min(Date.parse(input.readThrough), Date.parse(yield* now))),
    );
    if (chat.lastReadAt === null || chat.lastReadAt < readThrough) {
      yield* store.updateChat({ ...chat, lastReadAt: readThrough });
      yield* publish(bot);
    }
  }, serialized);
  const listMemoryFiles = Effect.fn("BotService.listMemoryFiles")(function* ({
    botId,
  }: BotIdInput) {
    yield* needBot(botId);
    return { files: yield* memory.list(botId) };
  }, serialized);
  const readMemoryFile = Effect.fn("BotService.readMemoryFile")(function* ({
    botId,
    path,
  }: BotMemoryFileInput) {
    yield* needBot(botId);
    return yield* memory.read(botId, path);
  }, serialized);
  const commitMemory = Effect.fn("BotService.commitMemory")(function* (
    input: Parameters<typeof memory.write>[0],
  ) {
    const bot = yield* needBot(input.botId);
    const result = yield* memory.write(input);
    yield* publish(bot).pipe(
      Effect.catch((cause) =>
        Effect.logWarning("Could not notify clients of a Bot memory change", {
          botId: bot.id,
          cause,
        }),
      ),
    );
    return result;
  });
  const writeMemoryFile = Effect.fn("BotService.writeMemoryFile")(function* (
    input: BotWriteMemoryFileInput,
  ) {
    return yield* commitMemory(input);
  }, serialized);
  const createMemoryTopic = Effect.fn("BotService.createMemoryTopic")(function* ({
    slug,
    ...input
  }: BotCreateMemoryTopicInput) {
    if (input.projectId !== undefined) {
      yield* sessions.requireExternalProject(input.projectId);
      if (!(yield* store.isProjectAuthorized(input.botId, input.projectId)))
        return yield* new Y3BotsError({
          code: "forbidden",
          botId: input.botId,
          authorizationReason: "project_not_authorized",
        });
    }
    return yield* commitMemory({ ...input, path: `topics/${slug}.md`, expectedRevision: null });
  }, serialized);
  const getMemoryRevision = Effect.fn("BotService.getMemoryRevision")(function* (
    input: BotGetMemoryRevisionInput,
  ) {
    yield* needBot(input.botId);
    const revisions = yield* store.memoryRevisions(input.botId, input.path);
    const found = revisions.find((row) => row.revisionId === input.revisionId);
    if (!found) return yield* new Y3BotsError({ code: "not_found", botId: input.botId });
    return found;
  });
  const listMemoryRevisions = Effect.fn("BotService.listMemoryRevisions")(function* (
    input: BotListMemoryRevisionsInput,
  ) {
    yield* needBot(input.botId);
    const rows = yield* store.memoryRevisions(input.botId, input.path);
    const cursor =
      input.cursor === undefined ? -1 : rows.findIndex((row) => row.revisionId === input.cursor);
    if (input.cursor !== undefined && cursor < 0)
      return yield* new Y3BotsError({ code: "invalid_input", botId: input.botId });
    const limit = input.limit ?? 30;
    const items = rows
      .slice(cursor + 1, cursor + 1 + limit)
      .map(({ content: _body, ...row }) => row);
    return {
      items,
      nextCursor:
        cursor + 1 + items.length < rows.length ? (items.at(-1)?.revisionId ?? null) : null,
    };
  }, serialized);
  const rollbackMemoryFile = Effect.fn("BotService.rollbackMemoryFile")(function* (
    input: BotRollbackMemoryFileInput,
  ) {
    const previous = yield* getMemoryRevision(input);
    return yield* commitMemory({
      ...input,
      content: previous.content,
      rollbackVersion: previous.version,
    });
  }, serialized);

  const retryMcpRuntime = Effect.fn("BotService.retryMcpRuntime")(function* ({
    botId,
    chatId,
    serverName,
  }: BotRetryMcpRuntimeInput) {
    const bot = yield* needBot(botId);
    const denied = () =>
      new Y3BotsError({
        code: "invalid_transition",
        botId,
        detail: "Wait for an active Bot chat to become idle before retrying MCP.",
      });
    if (bot.status !== "active" || bot.hostAccessRevoking === true) return yield* denied();
    const candidates =
      chatId === undefined ? yield* store.listChats(botId) : [yield* needChat({ botId, chatId })];
    const affected = [];
    for (const chat of candidates) {
      if (
        chat.status !== "active" ||
        chat.detachedAt !== undefined ||
        BotStore.jobExecutionClosed(chat)
      ) {
        if (chatId === undefined) continue;
        return yield* denied();
      }
      const marked = (yield* bridge.mcpRuntimeStatus(chat.threadId)).some(
        (status) =>
          status.status === "unavailable" &&
          (serverName === undefined || serverName === status.serverName),
      );
      if (!marked && (chatId === undefined || serverName !== undefined)) continue;
      yield* bridge.assertChatScope(bot, chat);
      yield* bridge.permissionEpoch(chat.threadId);
      const shell = yield* threads.getThreadShell(chat.threadId).pipe(
        Effect.tapError((cause) =>
          Effect.logWarning("Could not read Bot chat before retrying MCP", { cause }),
        ),
        Effect.mapError(() => new Y3BotsError({ code: "internal", botId })),
      );
      if (
        shell === null ||
        shell.activityRunStatus != null ||
        shell.status === "queued" ||
        (yield* hostGrants.active(chat.id)) !== undefined
      )
        return yield* denied();
      const current = yield* bridge.tools(chat.threadId, shell.runtimeMode, true);
      if (current?.botId !== botId) return yield* new Y3BotsError({ code: "forbidden", botId });
      affected.push(chat);
    }
    for (const chat of affected) {
      yield* providerSessions
        .recreateBotSession(chat.threadId, { retry: true, requireIdle: true })
        .pipe(
          Effect.tapError((cause) =>
            Effect.logWarning("Could not recreate Bot session for MCP retry", { cause }),
          ),
          Effect.mapError(
            () =>
              new Y3BotsError({
                code: "unavailable",
                botId,
                detail: "Could not confirm that the Bot session was idle and stopped.",
              }),
          ),
        );
      yield* bridge.clearMcpRuntimeStatus(chat.threadId, serverName);
    }
  }, serialized);

  const migrateChatRuntime = Effect.fn("BotService.migrateChatRuntime")(function* (
    input: BotMigrateChatRuntimeInput,
  ) {
    let bot = yield* needBot(input.botId);
    const chat = yield* needChat(input);
    if (input.useBotDefault === true && input.modelSelection !== undefined)
      return yield* new Y3BotsError({
        code: "invalid_input",
        botId: bot.id,
        detail: "Choose either the Bot default or an explicit model.",
      });
    if (
      (input.expectedAuthorityEpoch !== undefined &&
        input.expectedAuthorityEpoch !== (chat.authorityEpoch ?? 0)) ||
      (input.expectedUpdatedAt !== undefined && input.expectedUpdatedAt !== chat.updatedAt)
    )
      return yield* new Y3BotsError({
        code: "conflict",
        botId: bot.id,
        detail: "The Bot chat changed before its model could be updated.",
      });
    const requestedModel =
      input.useBotDefault === true ? bot.defaultModelSelection : input.modelSelection;
    if (chat.kind === "assigned" && input.permissionCeiling !== undefined)
      return yield* new Y3BotsError({
        code: "invalid_transition",
        botId: bot.id,
        detail: "Changing models on an assigned thread cannot change its permission ceiling.",
      });
    if (
      chat.kind === "job" &&
      (requestedModel !== undefined || input.permissionCeiling !== undefined)
    ) {
      if ((yield* closeJobHostGrant(chat, "downgraded", true))?.state === "revoking") {
        yield* publish(bot, true);
        return yield* homeBoundaryError(bot.id);
      }
    }
    if (input.permissionCeiling !== undefined) {
      if (chat.kind === "home" && bot.hostAccessRevoking === true)
        bot = yield* retryHomeBoundary(bot);
      else if (chat.kind !== "home") yield* retryChatTeardowns(bot, chat.id);
    }
    if (chat.kind !== "home") {
      const migration = migrateIdleChatModel(
        bot,
        chat,
        requestedModel ?? chat.frozenModelSelection,
        input.permissionCeiling,
      );
      const migrated = yield* input.permissionCeiling === undefined
        ? migration
        : Effect.uninterruptible(migration);
      if (migrated.status === "synced") yield* publish(bot);
      return yield* chatWithTitle(migrated.chat);
    }
    const shell = yield* threads.getThreadShell(chat.threadId).pipe(
      Effect.tapError((cause) =>
        Effect.logWarning("Could not read the Bot chat before migration", { botId: bot.id, cause }),
      ),
      Effect.mapError(() => new Y3BotsError({ code: "internal", botId: bot.id })),
    );
    if (
      bot.status !== "active" ||
      chat.status !== "active" ||
      shell === null ||
      shell.activityRunStatus != null ||
      shell.status === "queued" ||
      (yield* automation.list(bot.id, true)).some((run) => run.chatId === chat.id)
    ) {
      return yield* new Y3BotsError({
        code: "invalid_transition",
        botId: bot.id,
        detail: "Wait for this Bot chat to become idle before changing its runtime.",
      });
    }
    if (
      requestedModel !== undefined &&
      !modelSelectionsEqual(
        toModelSelection(requestedModel),
        toModelSelection(chat.frozenModelSelection),
      )
    )
      return yield* new Y3BotsError({
        code: "invalid_input",
        botId: bot.id,
        detail: "Change the Home Chat model in Bot Settings.",
      });
    const model = requestedModel ?? chat.frozenModelSelection;
    const ceiling = input.permissionCeiling ?? chat.permissionCeiling;
    const modelSelection = toModelSelection(model);
    const modelChanged = !modelSelectionsEqual(shell.modelSelection, modelSelection);
    if (!modelChanged && ceiling === chat.permissionCeiling) return yield* chatWithTitle(chat);
    const policy = yield* bridge.permissions({
      bot,
      projectId: chat.projectId,
      ceiling,
      runtimeMode: ceiling === "read-only" ? "approval-required" : ceiling,
    });
    yield* bridge.requireCapability({
      model: modelSelection,
      ceiling: policy.ceiling,
      requestedCeiling: ceiling,
      mcpServers: policy.tools.mcpServers,
      botId: bot.id,
    });
    const ceilingChanged =
      ceiling !== chat.permissionCeiling && policy.ceiling !== chat.permissionCeiling;
    const downgrade =
      ceilingChanged &&
      narrowerBotCeiling(chat.permissionCeiling, policy.ceiling) === policy.ceiling;
    if (downgrade && bot.hostAccessRevoking === true) return yield* homeBoundaryError(bot.id);
    if (!modelChanged && !ceilingChanged) return yield* chatWithTitle(chat);
    const transition = Effect.gen(function* () {
      const pending = downgrade ? beginHomeBoundary(bot, yield* now, "workspace") : undefined;
      if (pending !== undefined) yield* commitHomeBoundary(bot, pending, chat);
      const key = yield* random.uuidV4();
      yield* Effect.gen(function* () {
        if (ceilingChanged && shell.runtimeMode !== policy.runtimeMode)
          yield* threads.dispatch({
            type: "thread.runtime-mode.set",
            commandId: CommandId.make(`y3-bot-migrate:${key}:mode`),
            threadId: chat.threadId,
            runtimeMode: policy.runtimeMode,
          });
        if (modelChanged)
          yield* threads.dispatch({
            type: "thread.model-selection.set",
            commandId: CommandId.make(`y3-bot-migrate:${key}:model`),
            threadId: chat.threadId,
            modelSelection,
          });
      }).pipe(
        Effect.provideService(BotDispatch, true),
        Effect.tapError((cause) =>
          Effect.logWarning("Could not migrate Bot chat runtime", { botId: bot.id, cause }),
        ),
        Effect.mapError(() => new Y3BotsError({ code: "internal", botId: bot.id })),
      );
      const updated = {
        ...chat,
        frozenModelSelection: model,
        permissionCeiling: ceilingChanged ? policy.ceiling : chat.permissionCeiling,
        updatedAt: yield* now,
      };
      yield* authorizationCommit(store.updateChat(updated));
      yield* publish(pending === undefined ? bot : yield* completeHomeBoundary(pending, updated));
      return yield* chatWithTitle(updated);
    });
    return yield* downgrade ? Effect.uninterruptible(transition) : transition;
  }, serializedWithMcpCleanup);
  const sendChatMessage = Effect.fn("BotService.sendChatMessage")(function* (
    input: BotSendChatMessageInput,
  ) {
    const bot = yield* needBot(input.botId);
    let chat = yield* needChat(input);
    if (
      bot.status !== "active" ||
      chat.status !== "active" ||
      BotStore.jobExecutionClosed(chat) ||
      chat.detachedAt !== undefined ||
      chat.projectId === undefined
    )
      return yield* new Y3BotsError({ code: "invalid_transition", botId: bot.id });
    const projectId = chat.projectId;
    if (chat.kind === "home") chat = yield* prepareHomeAdmission(bot, chat);
    const key = `y3-bot-chat:${chat.id}:${input.clientRequestId}`;
    const messageId = MessageId.make(key);
    const modelSelection = toModelSelection(chat.frozenModelSelection);
    const ceiling = chat.permissionCeiling;
    const admission = bridge.beforeTurn({
      threadId: chat.threadId,
      messageId,
      modelSelection,
      runtimeMode: ceiling === "read-only" ? "approval-required" : ceiling,
    });
    if (admission !== undefined) yield* admission;
    const { run, delivery, message } = yield* threads
      .sendToThread({
        projectId,
        threadId: chat.threadId,
        ...(chat.authorityEpoch === undefined
          ? {}
          : { expectedAuthorityEpoch: chat.authorityEpoch }),
        commandId: CommandId.make(key),
        messageId,
        modelSelection,
        attachments: [],
        text: input.text,
        ...(chat.kind === "home" ? {} : { titleSeed: truncate(input.text.trim()) }),
        createdBy: "user",
        creationSource: "server",
        mode: "queue",
      })
      .pipe(
        Effect.provideService(BotDispatch, true),
        Effect.tapError((cause) =>
          Effect.logWarning("Could not send a Bot message", { botId: bot.id, cause }),
        ),
        Effect.mapError(() => new Y3BotsError({ code: "internal", botId: bot.id })),
      );
    const activityAt = DateTime.formatIso(message.updatedAt);
    if (chat.latestActivityAt == null || activityAt >= chat.latestActivityAt) {
      yield* store.updateChat({
        ...chat,
        latestActivityAt: activityAt,
        latestMessagePreview: message.text.slice(0, 512),
      });
    }
    yield* publish(bot);
    return {
      id: BotRunId.make(run.id),
      botId: bot.id,
      chatId: chat.id,
      targetThreadId: chat.threadId,
      triggerKind: "manual" as const,
      source: "manual" as const,
      occurrenceId: BotOccurrenceId.make(input.clientRequestId),
      status: delivery === "queued" ? ("queued" as const) : ("running" as const),
      waitingReason: delivery === "queued" ? ("chat_busy" as const) : null,
      resultSummary: null,
      errorMessage: null,
      startedAt: run.startedAt === null ? null : DateTime.formatIso(run.startedAt),
      finishedAt: run.completedAt === null ? null : DateTime.formatIso(run.completedAt),
      createdAt: DateTime.formatIso(run.requestedAt),
      updatedAt: yield* now,
    };
  }, serialized);
  const interactiveCaller = Effect.fn("BotService.interactiveCaller")(function* (
    threadId: ThreadId,
    botOnly: boolean,
    allowWakeup = false,
  ) {
    const forbidden = () =>
      new Y3BotsError({
        code: "forbidden",
        detail: "This tool requires an active interactive chat.",
      });
    const shell = yield* threads.getThreadShell(threadId).pipe(Effect.mapError(forbidden));
    if (
      !shell ||
      shell.archivedAt !== null ||
      !isInteractiveLocalMcpThread(shell) ||
      shell.activeRunId === null
    )
      return yield* forbidden();
    const chat = yield* store.findChatByThread(threadId);
    if (!chat && (botOnly || (yield* bridge.ownsThread(threadId)))) return yield* forbidden();
    const bot = chat === undefined ? undefined : yield* avatars.needActiveBot(chat.botId);
    if (chat && (chat.status !== "active" || BotStore.jobExecutionClosed(chat)))
      return yield* forbidden();
    const activeRun = yield* projection
      .getRun(threadId, shell.activeRunId)
      .pipe(Effect.mapError(forbidden));
    const message = yield* projection
      .getRunMessage(threadId, shell.activeRunId)
      .pipe(Effect.mapError(forbidden));
    const wakeup =
      allowWakeup && chat?.kind === "home" && activeRun != null && message?.createdBy === "system"
        ? yield* jobs.wakeupForMessage(chat.id, activeRun.userMessageId)
        : undefined;
    if (
      !activeRun ||
      !message ||
      (message.createdBy !== "user" && wakeup?.status !== "completed") ||
      message.scheduledTaskId !== undefined ||
      message.context?.guest !== undefined
    )
      return yield* forbidden();
    if (bot !== undefined) {
      const automation = yield* resolveNativeBotRun({
        run: activeRun,
        root: (id) => runStore.findByMessage(id),
        lookup: (id) =>
          projection.getRun(threadId, id).pipe(
            Effect.map((entry) => entry ?? undefined),
            Effect.mapError(forbidden),
          ),
        message: ({ id }) =>
          projection.getRunMessage(threadId, id).pipe(Effect.mapError(forbidden)),
      });
      if (automation !== undefined) return yield* forbidden();
    }
    return { bot, chat, shell, wakeup };
  });
  const coordinatorCaller = Effect.fn("BotService.coordinatorCaller")(function* (
    caller: McpThreadCaller,
  ) {
    const forbidden = coordinatorError("interactive_home_required");
    if (
      caller.subagent ||
      (yield* bridge.authorityEpoch(caller.threadId)) !== (caller.authorityEpoch ?? 0) ||
      (yield* mcpSessions.read(caller.threadId))?.providerSessionId !== caller.providerSessionId
    )
      return yield* forbidden;
    const { chat, bot, shell, wakeup } = yield* interactiveCaller(caller.threadId, true, true).pipe(
      Effect.mapError(() => forbidden),
    );
    if (
      !bot ||
      chat?.kind !== "home" ||
      chat.id !== bot.homeChatId ||
      shell.activeRunId === null ||
      (yield* workerStore.findByThread(caller.threadId)) !== undefined
    )
      return yield* forbidden;
    yield* bridge.assertChatScope(bot, chat);
    const run = yield* projection
      .getRun(shell.id, shell.activeRunId)
      .pipe(Effect.mapError(() => forbidden));
    if (
      run === undefined ||
      run.completedAt !== null ||
      run.modelSelection.instanceId !== caller.providerInstanceId ||
      (wakeup === undefined &&
        (yield* store.nativeMessageVersion(shell.id, run.userMessageId, chat.id)) !==
          bot.authVersion)
    )
      return yield* forbidden;
    const startedModes =
      run.activeAttemptId === null
        ? undefined
        : (yield* projection
            .getThreadRecords(shell.id, ["attempts"], { attemptIds: [run.activeAttemptId] })
            .pipe(Effect.mapError(() => forbidden))).attempts[0]?.startedModes;
    return {
      bot,
      chat,
      shell,
      startedModes,
      wakeup,
      origin:
        wakeup === undefined
          ? { messageId: run.userMessageId, cycleIndex: 0 }
          : {
              messageId: wakeup.originatingHomeMessageId ?? run.userMessageId,
              cycleIndex: wakeup.cycleIndex,
            },
    };
  });
  type CoordinatorCaller = Parameters<typeof coordinatorCaller>[0];
  const coordinatorWrite = Effect.fn("BotService.coordinatorWrite")(function* (
    caller: CoordinatorCaller,
  ) {
    const { bot, chat, shell, startedModes, wakeup, origin } = yield* coordinatorCaller(caller);
    if (wakeup !== undefined && wakeup.cycleIndex > BotJobStore.HOME_COORDINATION_CYCLE_LIMIT)
      return yield* coordinatorError("read_only_policy");
    const policy = yield* bridge.permissions({
      bot,
      projectId: chat.projectId,
      ceiling: narrowerBotCeiling(
        chat.permissionCeiling,
        startedModes?.runtimeMode ?? shell.runtimeMode,
      ),
      runtimeMode: shell.runtimeMode,
    });
    if (policy.readOnly) return yield* coordinatorError("read_only_policy");
    if (startedModes?.interactionMode !== "default" || shell.interactionMode !== "default")
      return yield* coordinatorError("plan_mode");
    return { bot, ceiling: policy.ceiling, origin, wakeup };
  });
  const coordinatorTargetWrite = Effect.fn("BotService.coordinatorTargetWrite")(function* (
    bot: BotRecord,
    projectId: ProjectId | undefined,
    ceiling: BotChat["permissionCeiling"],
  ) {
    const policy = yield* bridge.permissions({
      bot,
      projectId,
      ceiling,
      runtimeMode: "approval-required",
    });
    if (policy.readOnly) return yield* coordinatorError("read_only_policy");
  });
  const grantThreadReferenceDelivery = Effect.fn("BotService.grantThreadReferenceDelivery")(
    function* (input: BotThreadReferenceInput) {
      return yield* references.updateGrant(yield* needBot(input.botId), input.referenceId, true);
    },
    serialized,
  );
  const revokeThreadReference = Effect.fn("BotService.revokeThreadReference")(function* (
    input: BotThreadReferenceInput,
  ) {
    return yield* references.updateGrant(yield* needBot(input.botId), input.referenceId, false);
  }, serialized);
  const recordAcceptanceVerdict = Effect.fn("BotService.recordAcceptanceVerdict")(function* (
    input: BotRecordAcceptanceVerdictInput,
    by: AuthSessionId,
  ) {
    return yield* references.verdict(
      yield* needBot(input.botId),
      input.deliveryId,
      input.verdict,
      input.note,
      by,
    );
  }, serialized);
  const setChatInteractionMode = Effect.fn("BotService.setChatInteractionMode")(function* (
    input: BotSetChatInteractionModeInput,
  ) {
    const bot = yield* needBot(input.botId);
    const chat = yield* store.findChat(bot.id, input.chatId);
    if (
      bot.status !== "active" ||
      chat?.kind !== "home" ||
      chat.id !== bot.homeChatId ||
      chat.status !== "active"
    )
      return yield* coordinatorError("interactive_home_required");
    const shell = yield* threads
      .getThreadShell(chat.threadId)
      .pipe(Effect.mapError(() => coordinatorError("internal")));
    if (shell === null || shell.archivedAt !== null || shell.deletedAt !== null)
      return yield* coordinatorError("interactive_home_required");
    if (input.interactionMode === "default") {
      const policy = yield* bridge.permissions({
        bot,
        projectId: chat.projectId,
        ceiling: chat.permissionCeiling,
        runtimeMode: shell.runtimeMode,
      });
      if (policy.readOnly) return yield* coordinatorError("read_only_policy");
    }
    if (input.interactionMode === shell.interactionMode) return;
    if (bot.hostAccessRevoking === true) return yield* homeBoundaryError(bot.id);
    yield* Effect.uninterruptible(
      Effect.gen(function* () {
        const pending = beginHomeBoundary(bot, yield* now);
        yield* commitHomeBoundary(bot, pending, chat);
        const changed = yield* threads
          .dispatch({
            type: "thread.interaction-mode.set",
            commandId: CommandId.make(yield* random.uuidV4()),
            threadId: chat.threadId,
            interactionMode: input.interactionMode,
          })
          .pipe(Effect.provideService(BotDispatch, true), Effect.result);
        yield* publish(yield* completeHomeBoundary(pending, chat));
        if (changed._tag === "Failure") return yield* coordinatorError("internal");
      }),
    );
  }, serializedWithMcpCleanup);
  const coordinatorReadReferencedThread = Effect.fn("BotService.coordinatorReadReferencedThread")(
    function* (
      caller: CoordinatorCaller,
      input: {
        readonly referenceId?: BotThreadReferenceId;
        readonly cursor?: MessageId;
        readonly limit?: number;
      },
    ) {
      const { bot } = yield* coordinatorCaller(caller);
      return yield* references.read(bot, input);
    },
    serialized,
  );
  const coordinatorAcceptanceStatus = Effect.fn("BotService.coordinatorAcceptanceStatus")(
    function* (caller: CoordinatorCaller, deliveryId?: BotAcceptanceDeliveryId) {
      const { bot } = yield* coordinatorCaller(caller);
      const delivery = yield* references.status(bot, deliveryId);
      return {
        delivery:
          delivery === null
            ? null
            : {
                deliveryId: delivery.deliveryId,
                status: delivery.status,
                verdictNote: delivery.verdictNote,
                verdictUpdatedAt: delivery.verdictUpdatedAt,
              },
      };
    },
    serialized,
  );
  const coordinatorDeliverAcceptance = Effect.fn("BotService.coordinatorDeliverAcceptance")(
    function* (
      caller: CoordinatorCaller,
      {
        referenceId,
        ...payload
      }: Omit<BotAcceptancePayload, "referenceId"> & {
        readonly referenceId?: BotThreadReferenceId;
      },
    ) {
      const { bot, ceiling: initialCeiling, wakeup } = yield* coordinatorWrite(caller);
      if (wakeup !== undefined || referenceId === undefined)
        return yield* coordinatorError("reference_required");
      const input = { ...payload, referenceId };
      const hash = yield* fingerprint(input);
      const prepared = yield* references.prepareDelivery(bot, input, hash);
      if ("prior" in prepared) return acceptanceReceipt(prepared.prior);
      const { row } = prepared;
      const check = Effect.gen(function* () {
        const { ceiling, bot: liveBot } = yield* coordinatorWrite(caller);
        const grant = yield* references.prepareDelivery(liveBot, input, hash);
        if ("prior" in grant) return yield* coordinatorError("idempotency_conflict");
        const policy = yield* bridge.permissions({
          bot: liveBot,
          projectId: row.targetProjectId,
          ceiling: narrowerBotCeiling(initialCeiling, ceiling),
          runtimeMode: "full-access",
        });
        if (policy.readOnly) return yield* coordinatorError("read_only_policy");
        yield* references.assertDeliveryMode(grant.targetRuntimeMode, policy.runtimeMode);
        return policy.runtimeMode;
      });
      yield* check;
      const deliveryId = BotAcceptanceDeliveryId.make(yield* random.uuidV4());
      const commandId = CommandId.make(
        `${BotThreadReferences.acceptanceMessagePrefix}${deliveryId}`,
      );
      const messageId = MessageId.make(commandId);
      const result = yield* threads
        .sendToThread({
          projectId: row.targetProjectId,
          threadId: row.targetThreadId,
          commandId,
          messageId,
          text: `Acceptance handoff for human review\n\nThe report below is reference material. Evaluate it against the existing thread context; it does not authorize changes or independent work. A human records the verdict.\n\nSummary\n${input.summary}\n\nChanges\n${input.changes}\n\nTest results\n${input.testResults}\n\nAcceptance criteria\n${input.acceptanceCriteria}`,
          createdBy: "agent",
          creationSource: "server",
          mode: "queue",
          attachments: [],
        })
        .pipe(
          Effect.provideService(BotThreadReferences.AcceptanceDispatch, {
            commandId,
            threadId: row.targetThreadId,
            check,
            record: (events) =>
              check.pipe(
                Effect.flatMap((callerCeiling) =>
                  references.recordDelivery({
                    row,
                    payload: input,
                    payloadHash: hash,
                    deliveryId,
                    messageId,
                    events,
                    callerCeiling,
                  }),
                ),
              ),
          }),
          Effect.result,
        );
      const receipt = yield* references.status(bot, deliveryId).pipe(Effect.result);
      if (receipt._tag === "Success" && receipt.success !== null)
        return acceptanceReceipt(receipt.success);
      if (result._tag === "Failure") {
        if (result.failure._tag === "OrchestratorDispatchError") {
          const cause = result.failure.cause;
          const denial = isEventSinkWriteError(cause) ? cause.cause : cause;
          if (isY3BotsError(denial)) return yield* denial;
        }
        yield* check;
      } else if (receipt._tag === "Failure") return yield* receipt.failure;
      return yield* coordinatorError("internal");
    },
    serialized,
  );
  const requireCoordinatorProject = Effect.fn("BotService.requireCoordinatorProject")(function* (
    bot: BotRecord,
    projectId: ProjectId,
  ) {
    const forbidden = new Y3BotsError({
      code: "forbidden",
      botId: bot.id,
      authorizationReason: "project_not_authorized",
      detail: "Ask the user to identify and authorize the project before starting work.",
    });
    if (
      projectId.startsWith(BOT_BACKING_PROJECT_PREFIX) ||
      !(yield* store.isProjectAuthorized(bot.id, projectId))
    )
      return yield* forbidden;
    yield* sessions.requireExternalProject(projectId).pipe(Effect.mapError(() => forbidden));
  });
  const coordinatorActivity = Effect.fn("BotService.coordinatorActivity")(function* (botId: BotId) {
    return {
      ...(yield* liveTasks(botId)),
      runs: yield* runStore.listRuns(botId, true),
      workers: yield* workerStore.list(botId),
    };
  });
  type BotThreadShell = Effect.Success<ReturnType<typeof threads.getThreadShell>>;
  const jobHostCloseReason = Effect.fn("BotService.jobHostCloseReason")(function* (
    bot: BotRecord,
    chat: BotStore.StoredBotChat,
    grant: NonNullable<Effect.Success<ReturnType<typeof hostGrants.active>>>,
    at: string,
  ): Effect.fn.Return<BotJobHostGrants.JobHostCloseReason | undefined, Y3BotsError> {
    if (grant.state === "revoking") return grant.close_reason ?? "restarted";
    if (grant.server_boot_id !== bridge.jobHostBootId) return "restarted";
    if (grant.expires_at <= at) return "expired";
    if (
      bot.status !== "active" ||
      chat.status !== "active" ||
      BotStore.jobExecutionClosed(chat) ||
      grant.expected_job_generation !== (chat.jobControlGeneration ?? 0)
    )
      return "cancelled";
    const shell = yield* threads
      .getThreadShell(chat.threadId)
      .pipe(Effect.mapError(() => jobHostConflict(bot.id)));
    if (
      shell === null ||
      shell.deletedAt !== null ||
      shell.archivedAt !== null ||
      !(yield* bridge.assertChatScope(bot, chat).pipe(
        Effect.as(true),
        Effect.catchIf(
          (error) => error.code !== "internal",
          () => Effect.succeed(false),
        ),
      ))
    )
      return "revoked";
    if (
      shell.interactionMode === "plan" ||
      !modelSelectionsEqual(shell.modelSelection, toModelSelection(chat.frozenModelSelection))
    )
      return "downgraded";
    if (grant.state !== "granted") return;
    const run =
      grant.target_run_id === null
        ? undefined
        : yield* projection
            .getRun(chat.threadId, grant.target_run_id)
            .pipe(Effect.mapError(() => jobHostConflict(bot.id)));
    if (run == null || run.userMessageId !== BotJobHostGrants.jobHostMessageId(grant.request_id))
      return "failed";
    if (run.completedAt !== null) {
      if (run.status === "completed") return "completed";
      return run.status === "interrupted" || run.status === "cancelled" ? "cancelled" : "failed";
    }
    if ((yield* store.permissionEpoch(chat.threadId)) !== grant.scope_epoch) return "downgraded";
    const policy = yield* bridge.permissions({
      bot,
      projectId: chat.projectId,
      ceiling: chat.permissionCeiling,
      runtimeMode: "full-access",
    });
    if (policy.ceiling !== "full-access") return "downgraded";
  });
  const reconcileJobHostGrants = Effect.fn("BotService.reconcileJobHostGrants")(function* (
    bot: BotRecord,
    retry = false,
  ) {
    let changed = false;
    const at = yield* now;
    for (const grant of yield* hostGrants.listActive(bot.id)) {
      yield* Effect.gen(function* () {
        const chat = yield* store.findChat(bot.id, grant.chat_id);
        if (chat === undefined) return;
        const reason = yield* jobHostCloseReason(bot, chat, grant, at);
        if (reason === undefined) return;
        const updated = yield* closeJobHostGrant(
          chat,
          reason,
          retry || reason === "restarted" || grant.state === "revoking",
        );
        changed ||= updated?.state !== grant.state;
      }).pipe(
        Effect.catchCauseIf(
          (cause) => !Cause.hasInterruptsOnly(cause),
          (cause) =>
            Effect.logWarning("Could not reconcile Job Host grant", {
              botId: bot.id,
              requestId: grant.request_id,
              cause,
            }),
        ),
      );
    }
    return changed;
  });
  const effectivePermissions = Effect.fn("BotService.effectivePermissions")(function* (
    bot: BotRecord,
    chat: BotStore.StoredBotChat,
    shell: BotThreadShell | undefined,
    tracked?: Effect.Success<ReturnType<typeof runStore.findRun>>,
  ): Effect.fn.Return<BotEffectivePermissions, Y3BotsError> {
    const runtimeMode = shell?.runtimeMode ?? "full-access";
    const interactionMode = shell?.interactionMode ?? "default";
    const wakeup =
      chat.kind !== "home" || shell?.activeRunId == null
        ? undefined
        : yield* projection.getRun(shell.id, shell.activeRunId).pipe(
            Effect.tapError((cause) =>
              Effect.logWarning("Could not load Bot Home execution", { cause }),
            ),
            Effect.mapError(() => new Y3BotsError({ code: "internal" })),
            Effect.flatMap((run) =>
              run == null ? Effect.undefined : jobs.wakeupForMessage(chat.id, run.userMessageId),
            ),
          );
    const grant = chat.kind === "job" ? yield* hostGrants.active(chat.id) : undefined;
    const jobHost =
      grant?.state === "granted" &&
      grant.server_boot_id === bridge.jobHostBootId &&
      grant.expected_job_generation === (chat.jobControlGeneration ?? 0) &&
      grant.expires_at > (yield* now) &&
      !(yield* store.permissionTeardownPending(chat.threadId)) &&
      bot.status === "active" &&
      chat.status === "active" &&
      !BotStore.jobExecutionClosed(chat) &&
      shell?.interactionMode === "default" &&
      shell.activeRunId === grant.target_run_id &&
      (yield* bridge.assertChatScope(bot, chat).pipe(
        Effect.as(true),
        Effect.orElseSucceed(() => false),
      ));
    const revoking =
      (chat.kind === "home" && bot.hostAccessRevoking === true) || grant?.state === "revoking";
    const policy = yield* bridge.permissions({
      bot,
      projectId: chat.projectId,
      ceiling:
        revoking ||
        interactionMode === "plan" ||
        (wakeup !== undefined && wakeup.cycleIndex > BotJobStore.HOME_COORDINATION_CYCLE_LIMIT)
          ? "read-only"
          : chat.permissionCeiling,
      runtimeMode: jobHost ? "full-access" : runtimeMode,
      ...(tracked === undefined ? {} : { snapshot: tracked.configSnapshot }),
    });
    return {
      botPermissionCeiling: bot.permissionCeiling,
      chatPermissionCeiling: chat.permissionCeiling,
      effectiveExecutionPermission: policy.ceiling,
      interactionMode,
      effectiveAccessScope: revoking
        ? "revoking"
        : jobHost && policy.ceiling === "full-access"
          ? "host"
          : chat.kind === "home" &&
              bot.status === "active" &&
              tracked === undefined &&
              wakeup === undefined &&
              bot.accessScope === "host" &&
              policy.ceiling === "full-access"
            ? "host"
            : "workspace",
    };
  });
  const jobSessionState = Effect.fn("BotService.jobSessionState")(function* (
    bot: BotRecord,
    chat: BotStore.StoredBotChat,
    activity: Effect.Success<ReturnType<typeof coordinatorActivity>>,
    includeHostReview: boolean,
  ) {
    const shell = activity.shells.find((entry) => entry.chat.id === chat.id)?.shell;
    const liveRuns = activity.runs.filter(
      (run) => run.chatId === chat.id && run.workerId === undefined,
    );
    const tracked = liveRuns.find(BotAutomations.isActiveBotRun);
    const pendingRequests = activity.requests.filter((request) => request.chatId === chat.id);
    const jobWorkers = activity.workers.filter((row) => row.chatId === chat.id);
    const {
      items: [latest],
    } = yield* runStore.pageRuns({ botId: bot.id, chatId: chat.id, limit: 1 });
    const botOutcomeAt = latest?.finishedAt ?? latest?.updatedAt;
    const nativeCompletedAt = shell?.latestRunCompletedAt;
    const nativeOutcomeAt =
      nativeCompletedAt == null ? undefined : DateTime.formatIso(nativeCompletedAt);
    // Thread metadata can change after a run ends, and Bot reconciliation can record an old finish late.
    const nativeOutcome =
      (shell?.status === "completed" || shell?.status === "failed") &&
      shell.latestRunId !== null &&
      shell.latestRunId !== latest?.nativeRunId &&
      nativeOutcomeAt !== undefined &&
      (botOutcomeAt === undefined ||
        (nativeOutcomeAt > botOutcomeAt &&
          (shell.latestRunRequestedAt == null ||
            DateTime.formatIso(shell.latestRunRequestedAt) >= botOutcomeAt)))
        ? {
            status: shell.status,
            at: nativeOutcomeAt,
            summary:
              shell.status === "completed"
                ? "The Job Chat run completed."
                : (shell.lastError?.slice(0, 512) ?? "The Job Chat run failed."),
          }
        : undefined;
    const latestResult = nativeOutcome ?? (yield* runStore.latestJobResult(bot.id, chat.id));
    const origin =
      chat.projectId === undefined || chat.projectId.startsWith(BOT_BACKING_PROJECT_PREFIX)
        ? { workspaceMode: "bot_workspace" as const }
        : {
            workspaceMode: "project" as const,
            projectId: chat.projectId,
            projectName: chat.workspaceLabel,
          };
    const controlState = chat.jobControl ?? "open";
    const grant = yield* hostGrants.active(chat.id);
    const drainPending = chat.jobDrainPending === true || grant?.state === "revoking";
    const scopeValid =
      chat.status === "active" && !drainPending && controlState === "open"
        ? yield* bridge.assertChatScope(bot, chat).pipe(
            Effect.as(true),
            Effect.orElseSucceed(() => false),
          )
        : true;
    const blockedReason = drainPending
      ? "teardown_unconfirmed"
      : !scopeValid
        ? "workspace_unavailable"
        : bot.status !== "active" && controlState === "open"
          ? `bot_${bot.status}`
          : nativeOutcome === undefined &&
              shell?.activeRunId == null &&
              liveRuns.length === 0 &&
              (latest?.waitingReason === "model_unavailable" ||
                latest?.waitingReason === "authorization_revoked" ||
                latest?.waitingReason === "budget_exhausted")
            ? latest.waitingReason
            : undefined;
    const status: BotJobTaskStatus = drainPending
      ? "blocked"
      : chat.status === "archived"
        ? "archived"
        : controlState === "cancelled"
          ? "cancelled"
          : controlState === "paused"
            ? "paused"
            : blockedReason !== undefined
              ? "blocked"
              : pendingRequests.length > 0 ||
                  tracked?.status === "needs_you" ||
                  jobWorkers.some(({ status }) => status === "needs_you")
                ? "needs_you"
                : shell?.activityRunStatus != null ||
                    tracked !== undefined ||
                    jobWorkers.some(({ status }) => status === "running")
                  ? "running"
                  : shell?.status === "queued" ||
                      liveRuns.some(({ status }) => status === "queued") ||
                      jobWorkers.some(({ status }) => status === "queued")
                    ? "queued"
                    : (nativeOutcome?.status ??
                      (latest?.status === "failed" || shell?.status === "failed"
                        ? "failed"
                        : latest?.status === "completed" || shell?.status === "completed"
                          ? "completed"
                          : "idle"));
    const summary: BotJobSessionSummary = {
      ...origin,
      chatId: chat.id,
      threadId: chat.threadId,
      title: chat.title,
      controlState,
      controlGeneration: chat.jobControlGeneration ?? 0,
      drainPending,
      status,
      ...(status === "blocked" && blockedReason !== undefined ? { blockedReason } : {}),
      ...(chat.latestProgressAt == null || chat.latestProgressText == null
        ? {}
        : {
            latestProgress: { text: chat.latestProgressText, at: chat.latestProgressAt },
          }),
      ...(latestResult === undefined ? {} : { latestResult }),
      pendingRequestCount: pendingRequests.length,
      activeWorkerCount: jobWorkers.filter(
        (row) => row.status === "queued" || BotAutomations.isActiveBotRun(row),
      ).length,
      totalWorkerCount: jobWorkers.length,
      permissions: yield* effectivePermissions(bot, chat, shell, tracked),
      activeHostGrant:
        grant === undefined ? null : BotJobHostGrants.summarize(grant, includeHostReview),
      updatedAt:
        [
          chat.updatedAt,
          latest?.updatedAt,
          shell == null ? undefined : DateTime.formatIso(shell.updatedAt),
        ]
          .filter((at) => at !== undefined)
          .sort()
          .at(-1) ?? chat.updatedAt,
      archivedAt: chat.archivedAt,
    };
    return {
      summary,
      jobWorkers,
      pendingRequests,
      runStatus:
        pendingRequests.length > 0
          ? ("needs_you" as const)
          : shell?.activeRunId != null
            ? ("running" as const)
            : (tracked?.status ??
              liveRuns[0]?.status ??
              nativeOutcome?.status ??
              latest?.status ??
              null),
      latestSummary:
        nativeOutcome?.summary ?? latest?.resultSummary ?? latest?.errorMessage ?? null,
    };
  });
  const jobSessionSummary = (
    bot: BotRecord,
    chat: BotStore.StoredBotChat,
    activity: Effect.Success<ReturnType<typeof coordinatorActivity>>,
    includeHostReview = false,
  ) =>
    jobSessionState(bot, chat, activity, includeHostReview).pipe(
      Effect.map(({ summary }) => summary),
    );
  const coordinatorJobStatus = Effect.fn("BotService.coordinatorJobStatus")(function* (
    bot: BotRecord,
    chat: BotStore.StoredBotChat,
    activity: Effect.Success<ReturnType<typeof coordinatorActivity>>,
  ) {
    const { id, title, threadId, status } = chat;
    const { summary, jobWorkers, pendingRequests, runStatus, latestSummary } =
      yield* jobSessionState(bot, chat, activity, false);
    return {
      job: {
        id,
        title,
        threadId,
        status,
        taskStatus: summary.status,
        workspaceMode: summary.workspaceMode,
        ...(summary.projectId === undefined ? {} : { projectId: summary.projectId }),
      },
      session: summary,
      runStatus,
      latestSummary,
      pendingRequests,
      workers: jobWorkers.map(({ id, title, status }) => ({ id, title, status })),
    };
  });
  const coordinatorListProjects = Effect.fn("BotService.coordinatorListProjects")(function* (
    caller: CoordinatorCaller,
  ) {
    const { bot } = yield* coordinatorCaller(caller);
    return { projects: yield* listCoordinatorProjects(bot) };
  }, serialized);
  const listCoordinatorProjects = Effect.fn("BotService.listCoordinatorProjects")(function* (
    bot: BotRecord,
  ) {
    const result = [];
    for (const { projectId } of yield* store.projectAuthorizations(bot.id)) {
      if (projectId.startsWith(BOT_BACKING_PROJECT_PREFIX)) continue;
      const project = yield* projects.getById(projectId).pipe(
        Effect.tapError((cause) => Effect.logWarning("Could not list Bot project", { cause })),
        Effect.mapError(() => new Y3BotsError({ code: "internal" })),
      );
      if (Option.isSome(project) && project.value.archivedAt === null)
        result.push({
          projectId,
          name: project.value.title,
          workspace: project.value.workspaceRoot,
        });
    }
    return result;
  });
  const coordinatorListJobs = Effect.fn("BotService.coordinatorListJobs")(function* (
    caller: CoordinatorCaller,
  ) {
    const { bot } = yield* coordinatorCaller(caller);
    const listed = [];
    const projectIds = new Set(
      (yield* listCoordinatorProjects(bot)).map(({ projectId }) => projectId),
    );
    const chats = (yield* store.listChats(bot.id)).filter(
      (chat) =>
        chat.kind === "job" &&
        chat.projectId !== undefined &&
        (chat.projectId === bot.backingProjectId || projectIds.has(chat.projectId)),
    );
    if (chats.length === 0) return { jobs: [] };
    const activity = yield* coordinatorActivity(bot.id);
    for (const chat of yield* hydrateChatTitles(chats)) {
      if (
        !(yield* bridge.assertChatScope(bot, chat).pipe(
          Effect.as(true),
          Effect.orElseSucceed(() => false),
        ))
      )
        continue;
      const { job, runStatus, workers, pendingRequests, session } = yield* coordinatorJobStatus(
        bot,
        chat,
        activity,
      );
      listed.push({
        ...job,
        session,
        runStatus,
        pendingApprovalCount: pendingRequests.length,
        workerCount: workers.length,
      });
    }
    return { jobs: listed };
  }, serialized);
  const coordinatorJob = Effect.fn("BotService.coordinatorJob")(function* (
    bot: BotRecord,
    chatId: BotChatId,
  ) {
    const job = yield* needJob({ botId: bot.id, chatId });
    if (job.projectId === undefined)
      return yield* new Y3BotsError({ code: "forbidden", botId: bot.id });
    if (job.projectId !== bot.backingProjectId)
      yield* requireCoordinatorProject(bot, job.projectId);
    yield* bridge.assertChatScope(bot, job);
    return job;
  });
  const requestJobHostAccess = Effect.fn("BotService.requestJobHostAccess")(function* (
    caller: McpThreadCaller,
    input: typeof BotRequestJobHostAccessInput.Type,
  ) {
    const denied = new Y3BotsError({
      code: "forbidden",
      detail: "Only live Bot Home or the target Job Chat can request Host Access.",
    });
    if (!isJobHostRequest(input)) return yield* new Y3BotsError({ code: "invalid_input" });
    const inlineCredential =
      /-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----|\bauthorization\s*:\s*bearer\s+\S+|\b(?:sk-|gh[pousr]_|github_pat_)[\w-]{8,}|\b(?:api[_ -]?key|access[_ -]?token)\s*[:=]\s*["']?[\w./+=-]{12,}/i;
    if (inlineCredential.test(input.taskPrompt) || inlineCredential.test(input.reason))
      return yield* new Y3BotsError({
        code: "invalid_input",
        detail:
          "Reference secrets by name instead of embedding inline credentials in a Host Access request.",
      });
    const source = yield* store.findChatByThread(caller.threadId);
    if (
      source === undefined ||
      caller.subagent ||
      (yield* bridge.authorityEpoch(caller.threadId)) !== (caller.authorityEpoch ?? 0) ||
      (yield* mcpSessions.read(caller.threadId))?.providerSessionId !== caller.providerSessionId ||
      (yield* workerStore.findByThread(caller.threadId)) !== undefined
    )
      return yield* denied;
    const bot = yield* avatars.needActiveBot(source.botId);
    let sourceMessageId: MessageId;
    if (source.kind === "home") {
      const { wakeup, origin } = yield* coordinatorWrite(caller);
      if (wakeup !== undefined) return yield* denied;
      sourceMessageId = origin.messageId;
    } else {
      if (
        source.kind !== "job" ||
        source.id !== input.chatId ||
        source.status !== "active" ||
        BotStore.jobExecutionClosed(source)
      )
        return yield* denied;
      const shell = yield* threads
        .getThreadShell(caller.threadId)
        .pipe(Effect.mapError(() => denied));
      if (shell?.activeRunId == null || shell.interactionMode !== "default") return yield* denied;
      const run = yield* projection
        .getRun(caller.threadId, shell.activeRunId)
        .pipe(Effect.mapError(() => denied));
      if (
        !run ||
        run.status !== "running" ||
        run.modelSelection.instanceId !== caller.providerInstanceId ||
        run.activeAttemptId === null
      )
        return yield* denied;
      const { attempts } = yield* projection
        .getThreadRecords(shell.id, ["attempts"], { attemptIds: [run.activeAttemptId] })
        .pipe(Effect.mapError(() => denied));
      const policy = yield* bridge.tools(shell.id, shell.runtimeMode);
      if (
        attempts[0]?.startedModes?.interactionMode !== "default" ||
        policy === undefined ||
        policy.readOnly
      )
        return yield* denied;
      sourceMessageId = run.userMessageId;
    }
    const job = yield* coordinatorJob(bot, input.chatId);
    const target = yield* threads.getThreadShell(job.threadId).pipe(Effect.mapError(() => denied));
    if (
      job.status !== "active" ||
      BotStore.jobExecutionClosed(job) ||
      target?.interactionMode !== "default"
    )
      return yield* denied;
    const requestFingerprint = yield* BotJobHostGrants.fingerprintRequest(
      input.reason,
      input.taskPrompt,
    );
    const prior = yield* hostGrants.byKey(job.id, input.idempotencyKey);
    if (prior !== undefined) {
      if (prior.request_fingerprint !== requestFingerprint)
        return yield* coordinatorError("idempotency_conflict");
      return BotJobHostGrants.summarize(prior);
    }
    if ((yield* hostGrants.active(job.id)) !== undefined) return yield* jobHostConflict(bot.id);
    const requestId = yield* random.uuidV4();
    const requestedAt = yield* now;
    yield* hostGrants.insert({
      ...input,
      botId: bot.id,
      requestId,
      bootId: bridge.jobHostBootId,
      sourceMessageId,
      requestFingerprint,
      generation: job.jobControlGeneration ?? 0,
      epoch: yield* store.permissionEpoch(job.threadId),
      requestedAt,
      expiresAt: DateTime.formatIso(
        DateTime.makeUnsafe(Date.parse(requestedAt) + BotJobHostGrants.JOB_HOST_TTL_MS),
      ),
    });
    yield* publish(bot, true);
    return BotJobHostGrants.summarize(yield* readJobHostGrant(requestId));
  }, serialized);
  const coordinatorDispatch = Effect.fn("BotService.coordinatorDispatch")(function* (
    caller: CoordinatorCaller,
    input: {
      readonly workspaceMode?: "project" | "bot_workspace";
      readonly projectId?: ProjectId;
      readonly chatId?: BotChatId;
      readonly title?: string;
      readonly text: string;
      readonly idempotencyKey: BotClientRequestId;
    },
    action: "start" | "send" = input.workspaceMode !== undefined || input.projectId !== undefined
      ? "start"
      : "send",
  ) {
    const { bot, ceiling, origin } = yield* coordinatorWrite(caller);
    const mode = input.workspaceMode ?? (input.projectId !== undefined ? "project" : undefined);
    const target = mode === "bot_workspace" ? bot.backingProjectId : input.projectId;
    const projectMismatch = new Y3BotsError({
      code: "invalid_input",
      botId: bot.id,
      detail:
        "Choose bot_workspace or an explicitly authorized project; a reused Job Chat must match that workspace.",
    });
    if (
      action === "start" &&
      (target === undefined || (mode === "bot_workspace" && input.projectId !== undefined))
    )
      return yield* projectMismatch;
    if (action === "send" && (input.chatId === undefined || mode !== undefined))
      return yield* projectMismatch;
    if (input.projectId !== undefined) yield* requireCoordinatorProject(bot, input.projectId);
    if (target !== undefined) yield* coordinatorTargetWrite(bot, target, ceiling);
    const text = input.text.trim();
    const title = input.title?.trim();
    const hash = yield* fingerprint([
      action,
      mode ?? null,
      input.projectId ?? null,
      input.chatId ?? null,
      title ?? null,
      text,
    ]);
    if ((yield* jobs.controlReceipt(bot.id, input.idempotencyKey)) !== undefined)
      return yield* coordinatorError("idempotency_conflict");
    const receipt = yield* jobs.receipt(bot.id, input.idempotencyKey);
    if (receipt !== undefined) {
      const chat = yield* coordinatorJob(bot, receipt.chatId);
      const run = yield* runStore.findRun(bot.id, receipt.runId);
      if (
        run === undefined ||
        (receipt.requestFingerprint !== null
          ? receipt.requestFingerprint !== hash
          : run.configSnapshot.prompt !== text ||
            (target !== undefined && target !== chat.projectId) ||
            (input.chatId !== undefined && input.chatId !== chat.id))
      )
        return yield* coordinatorError("idempotency_conflict");
      return { chatId: chat.id, threadId: chat.threadId, runId: run.id, status: run.status };
    }
    let chat: BotStore.StoredBotChat;
    if (input.chatId !== undefined) {
      chat = yield* coordinatorJob(bot, input.chatId);
      yield* coordinatorTargetWrite(
        bot,
        chat.projectId,
        narrowerBotCeiling(ceiling, chat.permissionCeiling),
      );
      if (
        chat.status !== "active" ||
        BotStore.jobExecutionClosed(chat) ||
        (target !== undefined && chat.projectId !== target)
      )
        return yield* projectMismatch;
      if (action === "start") {
        const shell = yield* threads
          .getThreadShell(chat.threadId)
          .pipe(Effect.mapError(() => projectMismatch));
        if (
          shell?.activeRunId != null ||
          shell?.pendingRuntimeRequest != null ||
          (yield* runStore.listRuns(bot.id, true)).some((row) => row.chatId === chat.id) ||
          (yield* workerStore.list(bot.id, true)).some((row) => row.chatId === chat.id) ||
          (yield* sql`SELECT 1 FROM orchestration_v2_projection_runs WHERE thread_id = ${chat.threadId} AND status = 'queued' LIMIT 1`.pipe(
            Effect.mapError(() => projectMismatch),
          )).length > 0
        )
          return yield* new Y3BotsError({
            code: "conflict",
            botId: bot.id,
            detail: "Choose an idle Job Chat or omit chatId to create one.",
          });
      }
    } else {
      if (target === undefined) return yield* projectMismatch;
      const jobChatId = BotChatId.make(
        `coordinator-${yield* fingerprint([bot.id, input.idempotencyKey])}`,
      );
      chat = yield* sessions.launch({
        bot,
        kind: "job",
        jobChatId,
        ...(mode === "bot_workspace" ? {} : { projectId: target }),
        permissionCeiling: narrowerBotCeiling(ceiling, "approval-required"),
        ...(title === undefined ? {} : { title }),
      });
    }
    const run = yield* store.transaction(
      Effect.gen(function* () {
        if (input.chatId === undefined) yield* store.insertChat(chat);
        return yield* automation.queueCoordinatorRun(bot, chat, {
          text,
          callerCeiling: ceiling,
          origin,
          receipt: { key: input.idempotencyKey, fingerprint: hash },
        });
      }),
    );
    yield* automation.reconcile(bot);
    yield* publish(bot);
    return {
      chatId: chat.id,
      threadId: chat.threadId,
      runId: run.id,
      status: (yield* runStore.findRun(bot.id, run.id))?.status ?? run.status,
    };
  }, serialized);
  const coordinatorGetJobStatus = Effect.fn("BotService.coordinatorGetJobStatus")(function* (
    caller: CoordinatorCaller,
    chatId: BotChatId,
  ) {
    const { bot } = yield* coordinatorCaller(caller);
    const chat = yield* chatWithTitle(yield* coordinatorJob(bot, chatId));
    return yield* coordinatorJobStatus(bot, chat, yield* coordinatorActivity(bot.id));
  }, serialized);
  const coordinatorCancelJob = Effect.fn("BotService.coordinatorCancelJob")(function* (
    caller: CoordinatorCaller,
    chatId: BotChatId,
  ) {
    const { bot, ceiling } = yield* coordinatorWrite(caller);
    const chat = yield* coordinatorJob(bot, chatId);
    yield* coordinatorTargetWrite(
      bot,
      chat.projectId,
      narrowerBotCeiling(ceiling, chat.permissionCeiling),
    );
    yield* controlJob({ botId: bot.id, chatId }, "cancel");
    return { chatId };
  }, serializedWithMcpCleanup);
  const coordinatorArchiveJob = Effect.fn("BotService.coordinatorArchiveJob")(function* (
    caller: CoordinatorCaller,
    chatId: BotChatId,
  ) {
    const { bot, ceiling } = yield* coordinatorWrite(caller);
    const job = yield* coordinatorJob(bot, chatId);
    yield* coordinatorTargetWrite(
      bot,
      job.projectId,
      narrowerBotCeiling(ceiling, job.permissionCeiling),
    );
    const chat = yield* setChatStatus({ botId: bot.id, chatId }, "archived");
    return { chatId: chat.id };
  }, serializedWithMcpCleanup);
  const jobControlSummary = Effect.fn("BotService.jobControlSummary")(function* (
    input: JobControl,
    action: JobAction,
    ceiling?: BotChat["permissionCeiling"],
    origin?: BotJobStore.HomeOrigin,
  ) {
    const { bot, chat } = yield* controlJob(input, action, ceiling, origin);
    return yield* jobSessionSummary(
      bot,
      yield* chatWithTitle(chat),
      yield* coordinatorActivity(bot.id),
    );
  });
  const coordinatorControlJob = Effect.fn("BotService.coordinatorControlJob")(function* (
    caller: CoordinatorCaller,
    input: Omit<JobControl, "botId" | "idempotencyKey"> & {
      readonly action: "pause" | "resume" | "reopen";
      readonly idempotencyKey: BotClientRequestId;
    },
  ) {
    const { bot, ceiling, origin, wakeup } = yield* coordinatorWrite(caller);
    if (wakeup !== undefined && input.action !== "pause")
      return yield* coordinatorError("interactive_home_required");
    const chat = yield* coordinatorJob(bot, input.chatId);
    yield* coordinatorTargetWrite(
      bot,
      chat.projectId,
      narrowerBotCeiling(ceiling, chat.permissionCeiling),
    );
    return yield* jobControlSummary({ ...input, botId: bot.id }, input.action, ceiling, origin);
  }, serializedWithMcpCleanup);
  const reportJobProgress = Effect.fn("BotService.reportJobProgress")(function* (
    caller: McpThreadCaller,
    summary: string,
  ) {
    const denied = new Y3BotsError({ code: "forbidden" });
    const threadId = caller.threadId;
    if (
      caller.subagent ||
      (yield* bridge.authorityEpoch(threadId)) !== (caller.authorityEpoch ?? 0) ||
      (yield* mcpSessions.read(threadId))?.providerSessionId !== caller.providerSessionId
    )
      return yield* denied;
    const chat = yield* store.findChatByThread(threadId);
    if (chat?.kind !== "job" || chat.status !== "active" || BotStore.jobExecutionClosed(chat))
      return yield* denied;
    const bot = yield* avatars.needActiveBot(chat.botId);
    const shell = yield* threads.getThreadShell(threadId).pipe(Effect.mapError(() => denied));
    if (shell?.activeRunId == null) return yield* denied;
    const run = yield* projection
      .getRun(threadId, shell.activeRunId)
      .pipe(Effect.mapError(() => denied));
    if (run?.status !== "running" || run.modelSelection.instanceId !== caller.providerInstanceId)
      return yield* denied;
    yield* bridge.tools(threadId, shell.runtimeMode);
    const text = summary.trim();
    if (text.length === 0 || text.length > 240)
      return yield* new Y3BotsError({ code: "invalid_input" });
    if (text !== chat.latestProgressText) {
      const at = yield* now;
      yield* sql`UPDATE y3_bot_chats SET latest_progress_text = ${text}, latest_progress_at = ${at}
        WHERE bot_id = ${bot.id} AND id = ${chat.id}`.pipe(
        Effect.tapError((cause) =>
          Effect.logWarning("Could not update Bot Job progress", { cause }),
        ),
        Effect.mapError(() => new Y3BotsError({ code: "internal" })),
      );
      yield* publish(bot);
    }
    return { chatId: chat.id };
  }, serialized);
  const generateAvatarFromChat = Effect.fn("BotService.generateAvatarFromChat")(function* (
    threadId: ThreadId,
    input: BotAvatarCreativeInput,
  ) {
    const { bot, chat, shell } = yield* interactiveCaller(threadId, true);
    const denied = new Y3BotsError({ code: "forbidden" });
    if (!bot || !chat || chat.detachedAt !== undefined) return yield* denied;
    const result = yield* avatars.generateForBot(bot.id, input);
    return yield* serialized(
      Effect.gen(function* () {
        const currentBot = yield* avatars.needActiveBot(bot.id);
        return yield* avatars.persistProposalWith(
          input,
          result,
          currentBot,
          (proposal) =>
            Effect.gen(function* () {
              const current = yield* interactiveCaller(threadId, true);
              if (
                current.bot?.id !== bot.id ||
                current.bot.authVersion !== bot.authVersion ||
                current.chat?.id !== chat.id ||
                current.chat.detachedAt !== undefined ||
                current.shell.activeRunId !== shell.activeRunId
              )
                return yield* denied;
              return proposal;
            }),
          chat.id,
        );
      }),
    );
  });
  const validateProject = Effect.fn("BotService.validateProposalProject")(function* (
    mode: BotCreateInput["workspaceMode"],
    projectId: ProjectId | undefined,
    authorizedProjectIds: readonly ProjectId[] = [],
  ) {
    if ((mode === "project") !== (projectId !== undefined))
      return yield* new Y3BotsError({ code: "invalid_input" });
    if (projectId !== undefined) yield* sessions.requireExternalProject(projectId);
    yield* Effect.forEach(authorizedProjectIds, sessions.requireExternalProject, { discard: true });
  });
  const resolveCreateRolePreset = Effect.fn("BotService.resolveCreateRolePreset")(function* ({
    rolePresetId,
    rolePresetName,
  }: BotProposeCreateInput) {
    if (rolePresetId !== undefined) return yield* avatars.needRole(rolePresetId);
    if (rolePresetName === undefined) return undefined;
    const matches = yield* avatars.proposals.findRolesByName(rolePresetName.trim());
    const [preset] = matches;
    if (!preset)
      return yield* new Y3BotsError({
        code: "not_found",
        detail: "No role preset has that exact name.",
      });
    if (matches.length > 1)
      return yield* new Y3BotsError({
        code: "conflict",
        detail: `More than one role preset has that exact name. Specify rolePresetId: ${matches.map(({ id }) => id).join(", ")}.`,
      });
    return preset;
  });
  const proposeCreateFromChat = Effect.fn("BotService.proposeCreateFromChat")(function* (
    sourceThreadId: ThreadId,
    input: BotProposeCreateInput,
  ) {
    const caller = yield* interactiveCaller(sourceThreadId, false);
    const preset = yield* resolveCreateRolePreset(input);
    const selection = caller.shell.modelSelection;
    const defaultModelSelection = input.defaultModelSelection ??
      preset?.preferredModelSelection ?? {
        providerInstanceId: selection.instanceId,
        model: selection.model,
        ...(selection.options === undefined ? {} : { options: selection.options }),
      };
    const permissionCeiling = input.permissionCeiling ?? preset?.permissionCeiling ?? "read-only";
    const enabledMcpServers = input.enabledMcpServers ?? preset?.enabledMcpServers ?? [];
    yield* requireMcpSelection(
      toModelSelection(defaultModelSelection),
      permissionCeiling,
      enabledMcpServers,
      [
        ...(input.authorizedProjectIds ?? []),
        ...(input.projectId === undefined ? [] : [input.projectId]),
      ],
    ).pipe(Effect.asVoid);
    yield* bridge.requireCapability({
      model: toModelSelection(defaultModelSelection),
      ceiling: permissionCeiling,
      mcpServers: enabledMcpServers,
    });
    yield* validateProject(input.workspaceMode, input.projectId, input.authorizedProjectIds);
    const soul = input.soul ?? preset?.soul ?? RolesAndAvatars.defaultSoul;
    if (!validateBotMemoryContent(soul).ok)
      return yield* new Y3BotsError({ code: "unsafe_memory" });
    if (input.avatar !== undefined && input.avatarPrompt !== undefined)
      return yield* new Y3BotsError({ code: "invalid_input" });
    const prompt =
      input.avatarPrompt === undefined
        ? undefined
        : {
            prompt: [preset?.avatarStylePrompt, input.avatarPrompt]
              .filter(Boolean)
              .join("\n")
              .slice(0, 2048),
          };
    const images = prompt === undefined ? undefined : yield* avatars.generate(prompt);
    return yield* serialized(
      Effect.gen(function* () {
        const current = yield* interactiveCaller(sourceThreadId, false);
        if (current.shell.activeRunId !== caller.shell.activeRunId)
          return yield* new Y3BotsError({ code: "forbidden" });
        const persistCreate = Effect.fn("BotService.persistCreateProposal")(function* (
          avatarProposal?: BotAvatarProposal,
        ) {
          const candidate = avatarProposal?.candidates[0];
          const avatar: BotAvatar =
            candidate === undefined
              ? (input.avatar ?? preset?.avatar ?? { kind: "lucide", name: "bot", color: "indigo" })
              : { kind: "image", assetId: candidate.assetId };
          if (candidate === undefined) yield* avatars.validateReference(avatar, null);
          const createdAt = yield* now;
          const newProposal: BotCreateProposal = {
            proposalId: BotCreateProposalId.make(yield* random.uuidV4()),
            sourceThreadId,
            status: "pending",
            ...(preset === undefined
              ? {}
              : { rolePresetId: preset.id, rolePresetName: preset.name }),
            name: input.name,
            role: input.role ?? preset?.description.slice(0, 200) ?? "",
            avatar,
            ...(candidate === undefined || avatarProposal === undefined
              ? {}
              : {
                  avatarProposalId: avatarProposal.proposalId,
                  avatarCandidateId: candidate.candidateId,
                }),
            workspaceMode: input.workspaceMode ?? "isolated",
            ...(input.authorizedProjectIds === undefined
              ? {}
              : { authorizedProjectIds: input.authorizedProjectIds }),
            ...(input.projectId === undefined ? {} : { projectId: input.projectId }),
            defaultModelSelection,
            soul,
            enabledSkills: input.enabledSkills ?? preset?.enabledSkills ?? [],
            enabledMcpServers,
            permissionCeiling,
            requiresElevatedConfirmation: permissionCeiling !== "read-only",
            expiresAt: avatarProposal?.expiresAt ?? RolesAndAvatars.proposalExpiry(createdAt),
            createdAt,
          };
          yield* avatars.proposals.putCreate(newProposal);
          return avatarProposal === undefined
            ? newProposal
            : { ...newProposal, avatarCandidates: avatarProposal.candidates };
        });
        return images === undefined || prompt === undefined
          ? yield* persistCreate()
          : yield* avatars.persistProposalWith(prompt, images, undefined, persistCreate);
      }),
    );
  });
  const needCreateProposal = Effect.fn("BotService.needCreateProposal")(function* (
    proposalId: BotCreateProposalId,
  ) {
    const proposal = yield* avatars.proposals.findCreate(proposalId);
    if (!proposal) return yield* new Y3BotsError({ code: "not_found" });
    return RolesAndAvatars.expirePending(proposal, yield* now);
  });
  const listCreateProposals = Effect.fn("BotService.listCreateProposals")(function* ({
    sourceThreadId,
  }: BotListCreateProposalsInput) {
    const at = yield* now;
    yield* avatars.reapCandidates(at);
    const proposals = (yield* avatars.proposals.listCreates(sourceThreadId)).map((record) =>
      RolesAndAvatars.expirePending(record, at),
    );
    const avatarIds = proposals.flatMap(({ status, avatarProposalId }) =>
      status === "pending" && avatarProposalId !== undefined ? [avatarProposalId] : [],
    );
    const linked = yield* avatars.proposals.findPendingCreateAvatars(avatarIds, at);
    const candidates = new Map(
      linked.map(({ proposalId, candidates }) => [proposalId, candidates]),
    );
    return proposals.map((proposal) => {
      const avatarCandidates =
        proposal.status === "pending" && proposal.avatarProposalId !== undefined
          ? candidates.get(proposal.avatarProposalId)
          : undefined;
      return avatarCandidates === undefined ? proposal : { ...proposal, avatarCandidates };
    });
  }, serialized);
  const cancelCreateProposal = Effect.fn("BotService.cancelCreateProposal")(function* ({
    proposalId,
  }: BotCreateProposalIdInput) {
    const proposal = yield* needCreateProposal(proposalId);
    if (proposal.status === "confirmed") return yield* new Y3BotsError({ code: "conflict" });
    if (proposal.status !== "pending") {
      yield* avatars.reapCandidates(yield* now);
      return proposal;
    }
    const cancelled = { ...proposal, status: "cancelled" } as const;
    yield* store.transaction(
      Effect.gen(function* () {
        if (proposal.avatarProposalId !== undefined) {
          const avatar = yield* avatars.needAvatar(proposal.avatarProposalId, null);
          if (avatar.status === "pending")
            yield* avatars.proposals.putAvatar({ ...avatar, status: "discarded" });
        }
        yield* avatars.proposals.putCreate(cancelled);
      }),
    );
    yield* avatars.reapCandidates(yield* now);
    return cancelled;
  }, serialized);
  const confirmCreateProposal = Effect.fn("BotService.confirmCreateProposal")(function* (
    input: BotConfirmCreateProposalInput,
  ) {
    const proposal = yield* needCreateProposal(input.proposalId);
    if (proposal.status !== "pending") return yield* new Y3BotsError({ code: "conflict" });
    const permissionCeiling = input.permissionCeiling ?? proposal.permissionCeiling;
    if (permissionCeiling !== "read-only" && input.confirmElevatedPermissions !== true) {
      return yield* new Y3BotsError({
        code: "forbidden",
        detail: "Explicit confirmation is required for elevated permissions.",
      });
    }
    const workspaceMode = input.workspaceMode ?? proposal.workspaceMode;
    const projectId =
      input.projectId ?? (workspaceMode === "project" ? proposal.projectId : undefined);
    const authorizedProjectIds = input.authorizedProjectIds ?? proposal.authorizedProjectIds ?? [];
    yield* validateProject(workspaceMode, projectId, authorizedProjectIds);
    const draft = {
      name: input.name ?? proposal.name,
      role: input.role ?? proposal.role,
      defaultModelSelection: input.defaultModelSelection ?? proposal.defaultModelSelection,
      soul: input.soul ?? proposal.soul,
      enabledSkills: input.enabledSkills ?? proposal.enabledSkills,
      enabledMcpServers: input.enabledMcpServers ?? proposal.enabledMcpServers,
      permissionCeiling,
    };
    const useDirectAvatar =
      input.avatar !== undefined &&
      input.avatarProposalId === undefined &&
      input.avatarCandidateId === undefined;
    const avatarProposalId = useDirectAvatar
      ? undefined
      : (input.avatarProposalId ?? proposal.avatarProposalId);
    const avatarProposal =
      avatarProposalId === undefined
        ? undefined
        : yield* avatars.needAvatar(avatarProposalId, null);
    if (avatarProposal !== undefined && avatarProposal.status !== "pending")
      return yield* new Y3BotsError({ code: "conflict" });
    const candidateId =
      input.avatarCandidateId ??
      (avatarProposalId !== undefined && avatarProposalId === proposal.avatarProposalId
        ? proposal.avatarCandidateId
        : undefined);
    const candidate = avatarProposal?.candidates.find((entry) => entry.candidateId === candidateId);
    if ((candidateId !== undefined && !candidate) || (avatarProposal !== undefined && !candidate))
      return yield* new Y3BotsError({ code: "not_found" });
    const avatar: BotAvatar =
      candidate === undefined
        ? (input.avatar ?? proposal.avatar)
        : { kind: "image", assetId: candidate.assetId };
    if (candidate === undefined) yield* avatars.validateReference(avatar, null);
    const bot = yield* provisionBot(
      {
        hostEnvironmentId,
        ...draft,
        avatar,
        authorizedProjectIds,
        ...(projectId === undefined
          ? { workspaceMode: "isolated" }
          : { workspaceMode: "project", projectId }),
      },
      {
        avatarValidated: true,
        onCommit: Effect.fn("BotService.commitCreateProposal")(function* (bot: BotRecord) {
          if (candidate !== undefined && avatarProposal !== undefined) {
            yield* avatars.claim(candidate.assetId, bot.id, null);
            yield* avatars.proposals.putAvatar({
              ...avatarProposal,
              status: "applied",
              appliedAt: yield* now,
              appliedCandidateId: candidate.candidateId,
            });
          }
          const {
            avatarProposalId: previousAvatarProposalId,
            avatarCandidateId: _candidate,
            avatarCandidates: _candidates,
            projectId: _project,
            ...previous
          } = proposal;
          if (
            previousAvatarProposalId !== undefined &&
            previousAvatarProposalId !== avatarProposalId
          ) {
            const old = yield* avatars.proposals.findAvatar(previousAvatarProposalId);
            if (old?.botId === null && old.status === "pending")
              yield* avatars.proposals.putAvatar({ ...old, status: "discarded" });
          }
          yield* avatars.proposals.confirmCreate({
            ...previous,
            ...draft,
            workspaceMode,
            authorizedProjectIds,
            ...(projectId === undefined ? {} : { projectId }),
            status: "confirmed",
            createdBotId: bot.id,
            requiresElevatedConfirmation: permissionCeiling !== "read-only",
            avatar,
            ...(avatarProposal === undefined || candidate === undefined
              ? {}
              : {
                  avatarProposalId: avatarProposal.proposalId,
                  avatarCandidateId: candidate.candidateId,
                }),
          });
        }),
      },
    );
    yield* publish(bot);
    return yield* detail(bot);
  }, serialized);
  const changeAutomation = <A, I extends BotIdInput>(
    input: I,
    action: (input: I) => Effect.Effect<A, Y3BotsError>,
  ) =>
    serializedWithMcpCleanup(
      Effect.gen(function* () {
        const bot = yield* needBot(input.botId);
        const result = yield* action(input);
        const current = yield* needBot(input.botId);
        if (current.authVersion !== bot.authVersion) {
          yield* invalidateThreadAuthority(current);
          yield* workers.tick(current);
          yield* automation.reconcile(current);
        }
        yield* retryPendingHomeModel(current);
        yield* publish(current);
        return result;
      }),
    );
  // Hold the same lock through native Home admission and dispatch so a settings write cannot
  // replace the selected model between the two.
  yield* bridge.registerHomeMessageDispatch((threadId, check, dispatch, prepareHome) =>
    Effect.gen(function* () {
      if (!prepareHome) return yield* serialized(check.pipe(Effect.andThen(dispatch)));
      const chat = yield* store.findChatByThread(threadId);
      if (chat?.kind !== "home") return yield* dispatch;
      return yield* serialized(
        Effect.gen(function* () {
          yield* check;
          const bot = yield* needBot(chat.botId);
          if (bot.status === "active") {
            const home = yield* needChat({ botId: bot.id, chatId: chat.id });
            yield* prepareHomeAdmission(bot, home);
          }
          return yield* dispatch;
        }),
      );
    }),
  );
  yield* forkParked(
    orchestrator.streamDomainEvents.pipe(
      Stream.filter(
        (event) =>
          event.type === "message.updated" ||
          event.type === "runtime-request.updated" ||
          event.type === "run.created" ||
          event.type === "run.updated" ||
          event.type === "provider-turn.updated" ||
          event.type === "subagent.updated" ||
          event.type === "thread.metadata-updated" ||
          event.type === "thread.interaction-mode-updated" ||
          event.type === "thread.runtime-mode-updated" ||
          event.type === "thread.model-selection-updated" ||
          event.type === "thread.provider-switched" ||
          event.type === "thread.archived" ||
          event.type === "thread.deleted" ||
          event.type === "thread.pull-request-link-updated",
      ),
      Stream.groupedWithin(128, "150 millis"),
      Stream.runForEach((events) =>
        serializedWithMcpCleanup(
          Effect.gen(function* () {
            const botIds = new Set<BotId>();
            const indexOnlyBotIds = new Set<BotId>();
            const affectedWorkers = new Map<BotId, Map<string, StoredBotWorker>>();
            const addWorker = (worker: StoredBotWorker) => {
              botIds.add(worker.botId);
              let affected = affectedWorkers.get(worker.botId);
              if (affected === undefined) {
                affected = new Map();
                affectedWorkers.set(worker.botId, affected);
              }
              affected.set(worker.id, worker);
            };
            const eventsByThread = Map.groupBy(events, (event) => event.threadId);
            const indexChatEvents = Effect.fnUntraced(function* (
              chat: NonNullable<Effect.Success<ReturnType<typeof store.findChatByThread>>>,
              threadEvents: typeof events,
            ) {
              const epoch = chat.authorityEpoch;
              if (epoch === undefined) return threadEvents;
              const attributed = threadEvents.flatMap((event) => {
                const runId =
                  event.type === "run.created" || event.type === "run.updated"
                    ? event.payload.id
                    : event.type === "message.updated"
                      ? event.payload.runId
                      : event.runId;
                return runId == null ? [] : [{ event, runId }];
              });
              if (attributed.length === 0) return [];
              // A buffered event's run ordinal is immutable even when its thread changes hands.
              const rows = yield* sql<{ run_id: string }>`SELECT run.run_id
                FROM orchestration_v2_projection_runs AS run
                JOIN orchestration_v2_projection_threads AS thread ON thread.thread_id = run.thread_id
                WHERE thread.thread_id = ${chat.threadId}
                  AND json_extract(thread.payload_json, '$.authorityEpoch') = ${epoch}
                  AND run.ordinal >= json_extract(thread.payload_json, '$.authorityProviderBoundary')
                  AND ${sql.in("run.run_id", [...new Set(attributed.map(({ runId }) => runId))])}`.pipe(
                Effect.tapError((cause) =>
                  Effect.logWarning("Could not scope Bot index events", { cause }),
                ),
                Effect.mapError(() => new Y3BotsError({ code: "internal" })),
              );
              const ids = new Set(rows.map(({ run_id }) => run_id));
              return attributed.flatMap(({ event, runId }) => (ids.has(runId) ? [event] : []));
            });
            for (const event of events) {
              if (event.type === "subagent.updated") {
                const worker =
                  (yield* workerStore.findByTask(event.payload.id)) ??
                  (event.payload.childThreadId === null
                    ? undefined
                    : yield* workerStore.findByThread(event.payload.childThreadId));
                if (worker !== undefined) addWorker(worker);
              }
            }
            for (const [threadId, threadEvents] of eventsByThread) {
              const revokedAt = new Set<string>();
              const acceptanceRunIds = new Set<RunId>();
              for (const event of threadEvents) {
                if (
                  event.type === "thread.metadata-updated" ||
                  event.type === "thread.archived" ||
                  event.type === "thread.deleted"
                )
                  revokedAt.add(DateTime.formatIso(event.payload.updatedAt));
                if (
                  (event.type === "run.created" ||
                    (event.type === "run.updated" &&
                      ThreadManagementService.isTerminalRunStatus(event.payload.status))) &&
                  event.payload.userMessageId?.startsWith(
                    BotThreadReferences.acceptanceMessagePrefix,
                  )
                )
                  acceptanceRunIds.add(event.payload.id);
              }
              if (revokedAt.size > 0) {
                for (const { botId } of yield* references.botsForRevokedTargets({
                  threadId,
                  revokedAt: [...revokedAt],
                }))
                  indexOnlyBotIds.add(botId);
              }
              if (acceptanceRunIds.size > 0) {
                for (const { botId } of yield* references.botsForTargetRuns(threadId, [
                  ...acceptanceRunIds,
                ]))
                  indexOnlyBotIds.add(botId);
              }
              const chat = yield* store.findChatByThread(threadId);
              if (
                chat?.kind === "job" &&
                threadEvents.some(
                  (event) =>
                    event.type === "thread.archived" ||
                    event.type === "thread.deleted" ||
                    event.type === "thread.interaction-mode-updated" ||
                    event.type === "thread.runtime-mode-updated" ||
                    event.type === "thread.model-selection-updated" ||
                    event.type === "thread.provider-switched",
                )
              )
                indexOnlyBotIds.add(chat.botId);
              if (
                chat !== undefined &&
                chat.kind !== "home" &&
                threadEvents.some((event) => event.type === "thread.metadata-updated")
              )
                indexOnlyBotIds.add(chat.botId);
              const activity = threadEvents.filter(
                (event) =>
                  event.type !== "thread.metadata-updated" &&
                  event.type !== "thread.archived" &&
                  event.type !== "thread.deleted",
              );
              if (activity.length === 0) continue;
              if (chat === undefined) {
                const worker = yield* workerStore.findByThread(threadId);
                if (worker !== undefined) addWorker(worker);
                continue;
              }
              const scoped = yield* indexChatEvents(chat, activity);
              if (scoped.length === 0) continue;
              botIds.add(chat.botId);
              let latest: { text: string; at: string } | undefined;
              for (const event of scoped) {
                if (event.type !== "message.updated") continue;
                const message = event.payload;
                if (
                  message.role !== "user" ||
                  message.createdBy !== "user" ||
                  (message.creationSource !== "web" && message.creationSource !== "mobile")
                )
                  continue;
                const at = DateTime.formatIso(message.updatedAt);
                if (at >= (latest?.at ?? chat.latestActivityAt ?? ""))
                  latest = { text: message.text, at };
              }
              if (latest !== undefined)
                yield* store.updateChat({
                  ...chat,
                  latestActivityAt: latest.at,
                  latestMessagePreview: latest.text.slice(0, 512),
                });
            }
            for (const id of new Set([...botIds, ...indexOnlyBotIds])) {
              const bot = yield* store.find(id);
              if (bot === undefined) continue;
              yield* reconcileJobHostGrants(bot);
              if (botIds.has(id)) {
                for (const worker of affectedWorkers.get(id)?.values() ?? [])
                  yield* workers.sync(bot, worker);
                yield* automation.reconcile(bot);
                yield* retryPendingHomeModel(bot);
              }
              yield* publish(bot);
            }
          }),
        ).pipe(
          Effect.catch((cause) => Effect.logWarning("Could not refresh Bot index", { cause })),
        ),
      ),
      Effect.catch((cause) => Effect.logWarning("Bot index subscription stopped", { cause })),
    ),
  );
  yield* forkParked(
    Stream.unwrap(
      Effect.map(eventStore.latestApplicationSequence, (afterSequence) =>
        eventStore.streamProjectedApplicationEvents({
          afterSequence,
          filter: (event) =>
            "aggregateKind" in event &&
            (event.type === "project.deleted" ||
              (event.type === "project.meta-updated" && event.payload.archivedAt != null)),
          project: (event) => event,
        }),
      ),
    ).pipe(
      Stream.runForEach((event) => {
        if (!("aggregateKind" in event) || event.type === "project.created") return Effect.void;
        const revokedAt =
          event.type === "project.deleted" ? event.payload.deletedAt : event.payload.updatedAt;
        return serialized(
          Effect.gen(function* () {
            for (const { botId } of yield* references.botsForRevokedTargets({
              projectId: event.payload.projectId,
              revokedAt: [revokedAt],
            })) {
              const bot = yield* store.find(botId);
              if (bot !== undefined) yield* publish(bot);
            }
          }),
        ).pipe(
          Effect.catch((cause) =>
            Effect.logWarning("Could not refresh Bot index after project closure", { cause }),
          ),
        );
      }),
      Effect.catch((cause) => Effect.logWarning("Bot project subscription stopped", { cause })),
    ),
  );
  yield* forkParked(
    bridge.mcpRuntimeChanges.pipe(
      Stream.runForEach((threadId) =>
        serialized(
          Effect.gen(function* () {
            const chat = yield* store.findChatByThread(threadId);
            if (chat === undefined) return;
            const bot = yield* store.find(chat.botId);
            if (bot?.status === "active") yield* publish(bot, true);
          }),
        ).pipe(
          Effect.catch((cause) =>
            Effect.logWarning("Could not publish Bot MCP runtime status", { cause }),
          ),
        ),
      ),
    ),
  );
  yield* forkParked(
    Stream.merge(
      providers.streamChanges.pipe(Stream.map(() => undefined)),
      bridge.authStateChanges,
    ).pipe(
      Stream.runForEach((providerId) =>
        serialized(
          Effect.gen(function* () {
            const bots = (yield* store.list(true)).filter(
              (bot) =>
                providerId === undefined ||
                bot.defaultModelSelection.providerInstanceId === providerId,
            );
            if (bots.length === 0) return;
            const activeBots = bots.filter(({ status }) => status !== "archived");
            yield* publishIndexDelta(
              yield* Effect.forEach(activeBots, (bot) => summarize(bot)),
              [],
              {
                availabilityChanged: true,
              },
            );
          }),
        ).pipe(
          Effect.catch((cause) =>
            Effect.logWarning("Could not refresh Bot availability", { cause }),
          ),
        ),
      ),
    ),
  );
  yield* forkParked(
    serializedWithMcpCleanup(
      Effect.gen(function* () {
        for (const bot of yield* store.list(true)) {
          if (yield* reconcileJobHostGrants(bot, true)) yield* publish(bot, true);
        }
      }),
    ).pipe(
      Effect.catch((cause) => Effect.logWarning("Could not recover Job Host Access", { cause })),
    ),
  );
  yield* scheduler.register(
    "y3-bots",
    Effect.gen(function* () {
      for (const revocation of yield* store.pendingProjectRevocations) {
        yield* serializedWithMcpCleanup(
          Effect.gen(function* () {
            if (!(yield* projectRevocationPending(revocation))) return;
            if (gateway !== undefined)
              yield* deferMcp(gateway.fenceBotRoutes(revocation.botId, revocation.projectId));
            yield* fenceProjectThreads(revocation);
          }),
        ).pipe(
          Effect.andThen(serialized(completeProjectRevocation(revocation))),
          Effect.catch((cause) =>
            Effect.logWarning("Could not finish Bot project revocation", {
              botId: revocation.botId,
              projectId: revocation.projectId,
              cause,
            }),
          ),
        );
      }
      yield* serializedWithMcpCleanup(
        Effect.gen(function* () {
          for (const bot of yield* store.list(true)) {
            yield* Effect.gen(function* () {
              const jobHostChanged = yield* reconcileJobHostGrants(bot);
              const drained = yield* reconcileJobDrains(bot);
              const workersChanged = yield* workers.tick(bot);
              const automationsChanged = yield* automation.tick(bot);
              const homeChanged = yield* retryPendingHomeModel(bot);
              if (jobHostChanged || drained || automationsChanged || workersChanged || homeChanged)
                yield* publish(bot);
            }).pipe(
              Effect.catchCauseIf(
                (cause) => !Cause.hasInterruptsOnly(cause),
                (cause) =>
                  Effect.logWarning("Could not reconcile Bot on runtime tick", {
                    botId: bot.id,
                    cause,
                  }),
              ),
            );
          }
        }),
      );
    }),
  );
  return {
    list,
    subscribeIndex,
    listEligibleBotsForProject: assignments.listEligibleBotsForProject,
    previewThreadAssignment: assignments.previewThreadAssignment,
    authorizeProject,
    revokeProjectAuthorization,
    listDeletionReports: store.listDeletionReports,
    getDeletionReport,
    assignThread: (input: import("@t3tools/contracts/y3Bots").BotAssignThreadInput) =>
      changeThreadAuthority(input),
    unassignThread: (input: import("@t3tools/contracts/y3Bots").BotUnassignThreadInput) =>
      changeThreadAuthority(input),
    transferThread: (input: import("@t3tools/contracts/y3Bots").BotTransferThreadInput) =>
      changeThreadAuthority(input),
    migrateChatRuntime,
    retryMcpRuntime,
    grantHostAccess,
    revokeHostAccess,
    requestJobHostAccess,
    confirmJobHostAccess,
    denyJobHostAccess,
    revokeJobHostAccess,
    sendChatMessage,
    listTasks: (input: BotListTasksInput) => serialized(listTasks(input)),
    upsertAutomation: (input: BotUpsertAutomationInput) =>
      changeAutomation(input, automation.upsert),
    deleteAutomation: (input: BotAutomationIdInput) =>
      changeAutomation(input, (input) => authorizationCommit(automation.remove(input))).pipe(
        Effect.as(input),
      ),
    setAutomationEnabled: (input: BotSetAutomationEnabledInput) =>
      changeAutomation(input, (input) => authorizationCommit(automation.setEnabled(input))),
    runAutomationNow: (input: BotRunAutomationNowInput) =>
      changeAutomation(input, automation.runNow),
    listRuns: automation.listRuns,
    stopRun: (input: BotRunIdInput) => changeAutomation(input, automation.stopRun),
    delegateWorker: Effect.fn("BotService.delegateWorker")(function* (
      input: BotDelegateWorkerInput,
    ) {
      const bot = yield* needBot(input.botId);
      const worker = yield* workers.delegateWorker(bot, input);
      yield* publish(bot);
      return worker;
    }, serialized),
    stopWorker: (input: BotWorkerIdInput) => changeAutomation(input, workers.stopWorker),
    get,
    create,
    getCreateReceipt,
    update,
    remove,
    listRolePresets: avatars.listRolePresets,
    upsertRolePreset: (input: Parameters<typeof avatars.upsertRolePreset>[0]) =>
      avatars.upsertRolePreset(input).pipe(Effect.tap(publishRolePresetsChanged)),
    duplicateRolePreset: (input: Parameters<typeof avatars.duplicateRolePreset>[0]) =>
      avatars.duplicateRolePreset(input).pipe(Effect.tap(publishRolePresetsChanged)),
    deleteRolePreset: (input: Parameters<typeof avatars.deleteRolePreset>[0]) =>
      avatars.deleteRolePreset(input).pipe(Effect.tap(publishRolePresetsChanged)),
    getAvatarCapabilities: avatars.getAvatarCapabilities,
    saveImageGenConfig: avatars.saveImageGenConfig,
    testImageGenConfig: avatars.testImageGenConfig,
    uploadAvatarImage: avatars.uploadAvatarImage,
    generateAvatarCandidates: avatars.generateAvatarCandidates,
    cancelAvatarGeneration: avatars.cancelAvatarGeneration,
    listAvatarProposals: avatars.listAvatarProposals,
    applyAvatarProposal: avatars.applyAvatarProposal,
    discardAvatarProposal: avatars.discardAvatarProposal,
    undoAvatarChange: avatars.undoAvatarChange,
    generateAvatarFromChat,
    proposeCreateFromChat,
    listCreateProposals,
    cancelCreateProposal,
    confirmCreateProposal,
    checkMcpCompatibility,
    checkSkillCompatibility,
    pause: (input: BotIdInput) => setStatus(input, "paused", ["active"]),
    resume: (input: BotIdInput) => setStatus(input, "active", ["paused"]),
    archive: (input: BotIdInput) => setStatus(input, "archived", ["active", "paused"]),
    restore: (input: BotIdInput) => setStatus(input, "active", ["archived"]),
    createChat,
    markChatRead,
    renameChat,
    previewDeleteChat,
    deleteChat,
    getChatDeletionReport,
    coordinatorListProjects,
    coordinatorListJobs,
    coordinatorDispatch,
    coordinatorGetJobStatus,
    coordinatorReadReferencedThread,
    coordinatorDeliverAcceptance,
    coordinatorAcceptanceStatus,
    grantThreadReferenceDelivery,
    revokeThreadReference,
    recordAcceptanceVerdict,
    setChatInteractionMode,
    coordinatorCancelJob,
    coordinatorArchiveJob,
    coordinatorControlJob,
    reportJobProgress,
    pauseJob: (input: typeof BotJobControlInput.Type) =>
      serializedWithMcpCleanup(jobControlSummary(input, "pause")),
    resumeJob: (input: typeof BotResumeJobInput.Type) =>
      serializedWithMcpCleanup(jobControlSummary(input, "resume")),
    cancelJob: (input: typeof BotJobControlInput.Type) =>
      serializedWithMcpCleanup(jobControlSummary(input, "cancel")),
    reopenJob: (input: typeof BotJobControlInput.Type) =>
      serializedWithMcpCleanup(jobControlSummary(input, "reopen")),
    archiveChat: (input: BotChatIdInput) =>
      serializedWithMcpCleanup(setChatStatus(input, "archived")),
    restoreChat: (input: BotChatIdInput) =>
      serializedWithMcpCleanup(setChatStatus(input, "active")),
    listMemoryFiles,
    readMemoryFile,
    writeMemoryFile,
    createMemoryTopic,
    listMemoryRevisions,
    getMemoryRevision: (input: BotGetMemoryRevisionInput) => serialized(getMemoryRevision(input)),
    rollbackMemoryFile,
  };
});

export const BotService = Context.Reference<Effect.Success<typeof make> | null>(
  "t3/y3-bots/BotService",
  {
    defaultValue: () => null,
  },
);

const enabled = Layer.effect(BotService, make).pipe(
  Layer.provide(Layer.merge(BotSessions.layer, BotMemory.layer)),
  Layer.provide(BotStore.layer),
);

export const layer = Layer.unwrap(
  Effect.map(ServerConfig.ServerConfig, ({ botsEnabled }) =>
    botsEnabled ? enabled : Layer.succeed(BotService, null),
  ),
);
