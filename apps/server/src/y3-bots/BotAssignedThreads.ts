import {
  BotChatId,
  BotThreadAuthority,
  Y3BotsError,
  isBotBackingProjectId,
  type BotAssignThreadInput,
  type BotEligiblePreview,
  type BotIndexDelta,
  type BotModelSelection,
  type BotThreadBlockingReason,
  type BotPermissionCeiling,
  type BotRecord,
  type BotPreviewThreadAssignmentResult,
  type BotTransferThreadInput,
  type BotUnassignThreadInput,
} from "@t3tools/contracts/y3Bots";
import {
  CommandId,
  EventId,
  type ProjectId,
  type EnvironmentId,
  type ThreadId,
} from "@t3tools/contracts/baseSchemas";
import {
  OrchestrationV2AppThread,
  type OrchestrationV2DomainEvent,
} from "@t3tools/contracts/orchestrationV2";
import { ProviderRequestKind } from "@t3tools/contracts/providerPolicy";
import type { BotId } from "@t3tools/contracts/botIds";
import { modelSelectionsEqual } from "@t3tools/shared/model";
import { pendingBackgroundTurnItems } from "@t3tools/shared/orchestrationV2PendingBackgroundWork";
import { narrowerBotCeiling } from "@t3tools/y3-bots/permissions";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as SqlClient from "effect/sql/SqlClient";
import * as NodeUtil from "node:util";
import type { PendingOrchestrationEffectV2 } from "../orchestration-v2/EffectOutbox.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import { BotExecutionBridge, isBotThread, toModelSelection } from "./BotExecutionBridge.ts";
import * as BotSessions from "./BotSessions.ts";
import * as BotStore from "./BotStore.ts";
import { makeWorkerStore } from "./BotWorkerStore.ts";

const { modelSelection, runtimeMode, interactionMode } = OrchestrationV2AppThread.fields;
const Restore = Schema.fromJsonString(
  Schema.Struct({ modelSelection, runtimeMode, interactionMode }),
);
const encodeRestore = Schema.encodeEffect(Restore);
const decodeRestore = Schema.decodeEffect(Restore);
const AuthorityReceipt = Schema.fromJsonString(BotThreadAuthority);
const decodeReceipt = Schema.decodeEffect(AuthorityReceipt);
const encodeReceipt = Schema.encodeEffect(AuthorityReceipt);
const encodeConfirmation = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));
const fault = () => new Y3BotsError({ code: "internal" });
const isY3BotsError = Schema.is(Y3BotsError);
const isApprovalRequestKind = Schema.is(ProviderRequestKind);
const blocked = (code: "conflict" | "forbidden", blockingReasonCode: BotThreadBlockingReason) =>
  new Y3BotsError({ code, blockingReasonCode });
const busy = (
  blockingReasonCode: NonNullable<BotPreviewThreadAssignmentResult["busyReasonCode"]>,
  detail?: string,
) => ({ blockingReasonCode, ...(detail === undefined ? {} : { detail }) });
const conflict = (detail: string) => new Y3BotsError({ code: "conflict", detail });
const changeInput = (
  input: BotAssignThreadInput | BotUnassignThreadInput | BotTransferThreadInput,
) =>
  JSON.stringify({
    epoch: input.expectedAuthorityEpoch,
    chat: "expectedChatId" in input ? input.expectedChatId : null,
    target: "botId" in input ? input.botId : "targetBotId" in input ? input.targetBotId : null,
    version: "expectedConfirmationVersion" in input ? input.expectedConfirmationVersion : null,
    ceiling: "ceiling" in input ? input.ceiling : null,
    ...("authorizeProject" in input && input.authorizeProject === true
      ? { authorizeProject: true }
      : {}),
  });

export const make = Effect.fn("BotAssignedThreads.make")(function* (
  hostEnvironmentId: EnvironmentId,
) {
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const store = yield* BotStore.BotStore;
  const workers = yield* makeWorkerStore;
  const projects = yield* ProjectStore.ProjectStoreV2;
  const sessions = yield* BotSessions.BotSessions;
  const bridge = yield* BotExecutionBridge;
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const providers = yield* ProviderRegistry.ProviderRegistry;
  const sql = yield* SqlClient.SqlClient;
  const random = yield* SecureRandom.SecureRandom;

  const readIdleRecords = (threadId: ThreadId) =>
    orchestrator
      .getThreadRecords(
        threadId,
        [
          "runs",
          "runtimeRequests",
          "subagents",
          "contextTransfers",
          "providerSessions",
          "providerThreads",
        ],
        {
          runStatuses: ["queued", "preparing", "starting", "running", "waiting"],
          runtimeRequestStatuses: ["pending"],
        },
      )
      .pipe(Effect.mapError(fault));

  const readState = Effect.fn("BotAssignedThreads.readState")(function* (threadId: ThreadId) {
    if (
      isBotThread(threadId) ||
      (yield* store.ownsThread(threadId)) ||
      (yield* bridge.isThreadDeleted(threadId))
    ) {
      return yield* new Y3BotsError({
        code: "forbidden",
        detail: "Only ordinary project threads can be assigned.",
      });
    }
    const shell = yield* orchestrator.getThreadShell(threadId).pipe(Effect.mapError(fault));
    if (shell === null) return yield* new Y3BotsError({ code: "not_found" });
    const records = yield* readIdleRecords(threadId);
    const chat = yield* store.findChatByThread(threadId);
    const bot = chat === undefined ? undefined : yield* store.find(chat.botId);
    const authority = yield* store.authority(threadId);
    const project = Option.getOrUndefined(
      yield* projects.get(records.thread.projectId).pipe(Effect.mapError(fault)),
    );
    const assignment =
      chat?.authorityEpoch === undefined || bot === undefined
        ? null
        : {
            environmentId: hostEnvironmentId,
            threadId,
            chatId: chat.id,
            botId: bot.id,
            botName: bot.name,
            authorityEpoch: chat.authorityEpoch,
          };
    return { records, chat, bot, authority, assignment, project };
  });
  type State = Effect.Success<ReturnType<typeof readState>>;

  const busyBlocker = Effect.fn("BotAssignedThreads.busyBlocker")(function* (
    state: Pick<State, "records" | "chat">,
    probeRuntime: boolean,
    deleting = false,
  ) {
    const {
      records: { thread, runs, runtimeRequests, contextTransfers, subagents, providerThreads },
    } = state;
    const workerActivity =
      state.chat?.kind === "assigned" || state.chat?.kind === "job"
        ? yield* sql<{ kind: string | null }>`SELECT DISTINCT request.kind
            FROM y3_bot_workers AS worker
            LEFT JOIN orchestration_v2_projection_runtime_requests AS request
              ON request.thread_id = worker.worker_thread_id AND request.status = 'pending'
            WHERE worker.chat_id = ${state.chat.id} AND (
              request.kind IS NOT NULL OR
              EXISTS (SELECT 1 FROM orchestration_v2_projection_runs AS run
                WHERE run.thread_id = worker.worker_thread_id
                  AND run.status IN ('queued', 'preparing', 'starting', 'running', 'waiting')) OR
              EXISTS (SELECT 1 FROM orchestration_v2_projection_subagents AS subagent
                WHERE subagent.thread_id = worker.worker_thread_id
                  AND (subagent.status IN ('pending', 'running', 'waiting')
                    OR json_extract(subagent.payload_json, '$.parked') = 1)) OR
              EXISTS (SELECT 1 FROM orchestration_v2_effect_outbox AS effect
                WHERE effect.thread_id = worker.worker_thread_id AND effect.status IN ('pending', 'running')
                  AND (${deleting ? 1 : 0} = 0 OR effect.effect_type NOT IN ('provider-session.detach', 'thread-title.generate')))
            )`
        : [];
    const pendingKinds = [
      ...runtimeRequests.filter(({ status }) => status === "pending").map(({ kind }) => kind),
      ...workerActivity.flatMap(({ kind }) => (kind === null ? [] : [kind])),
    ];
    if (pendingKinds.some(isApprovalRequestKind)) return busy("runtime_request_pending");
    if (pendingKinds.length > 0)
      return busy("runtime_request_pending", `Pending runtime request: ${pendingKinds[0]}.`);
    if (runs.length > 0) return busy("turn_active");
    if (bridge.hasActiveToolCall(thread.id)) return busy("tool_call_active");
    if (!deleting && thread.worktreePath === null) {
      const unresolved = yield* sql`SELECT 1 FROM orchestration_v2_projection_runs
        WHERE thread_id = ${thread.id} AND ordinal >= ${thread.authorityProviderBoundary ?? 0}
          AND status IN ('failed', 'interrupted')
          AND json_extract(payload_json, '$.startedAt') IS NULL
          AND json_extract(payload_json, '$.workspacePreparation.type') = 'worktree' LIMIT 1`;
      if (unresolved.length > 0) return busy("workspace_preparation_pending");
    }
    if (workerActivity.length > 0) return busy("worker_active");
    if (
      subagents.some(
        ({ status, parked }) =>
          status === "pending" || status === "running" || status === "waiting" || parked === true,
      ) ||
      providerThreads.some(
        ({ pendingBackgroundTasks }) => (pendingBackgroundTasks?.length ?? 0) > 0,
      )
    )
      return busy("child_work_active");
    if (contextTransfers.some(({ status }) => status === "pending") || thread.handoff !== undefined)
      return busy("handoff_pending");
    const unsettled = yield* sql`SELECT 1 FROM orchestration_v2_effect_outbox
      WHERE thread_id = ${thread.id} AND status IN ('pending', 'running')
        AND (${deleting ? 1 : 0} = 0 OR effect_type NOT IN ('provider-session.detach', 'thread-title.generate')) LIMIT 1`;
    if (unsettled.length > 0) return busy("effect_settling");
    if (probeRuntime && (yield* orchestrator.threadAuthorityBackgroundBusy(thread.id)))
      return busy("provider_work_active");
    return null;
  }, Effect.mapError(fault));

  const migrateIdleModel = Effect.fn("BotAssignedThreads.migrateIdleModel")(function* <R>(
    chat: BotStore.StoredBotChat,
    model: BotModelSelection,
    modelOnly: boolean,
    fenceMcp: (threadId: ThreadId) => Effect.Effect<void, never, R>,
    verify: (thread: OrchestrationV2AppThread) => Effect.Effect<
      | {
          permissionCeiling: BotPermissionCeiling;
          runtimeMode: OrchestrationV2AppThread["runtimeMode"];
          interactionMode: OrchestrationV2AppThread["interactionMode"];
        }
      | undefined,
      Y3BotsError
    >,
  ) {
    const { threadId, botId } = chat;
    const unavailable = () =>
      new Y3BotsError({
        code: "unavailable",
        botId,
        detail: "The Bot chat workspace is unavailable.",
      });
    const workerThreads = sql<{
      threadId: ThreadId;
    }>`SELECT worker.worker_thread_id AS "threadId"
      FROM y3_bot_workers AS worker
      JOIN orchestration_v2_projection_threads AS thread ON thread.thread_id = worker.worker_thread_id
      WHERE worker.chat_id = ${chat.id} AND thread.deleted_at IS NULL`.pipe(
      Effect.map((rows) => rows.map(({ threadId }) => threadId)),
      Effect.mapError(fault),
    );
    const ensureIdle = Effect.fn("BotAssignedThreads.ensureModelMigrationIdle")(function* (
      probeRuntime: boolean,
    ) {
      const shell = yield* orchestrator.getThreadShell(threadId).pipe(Effect.mapError(fault));
      const current = yield* store.findChat(botId, chat.id);
      if (
        current?.status !== "active" ||
        current.detachedAt !== undefined ||
        shell === null ||
        shell.archivedAt !== null ||
        shell.deletedAt !== null ||
        shell.projectId !== chat.projectId
      )
        return yield* unavailable();
      const records = yield* readIdleRecords(threadId);
      if (
        current.updatedAt !== chat.updatedAt ||
        current.authorityEpoch !== chat.authorityEpoch ||
        (records.thread.authorityEpoch ?? 0) !== (chat.authorityEpoch ?? 0)
      )
        return yield* conflict("The Bot chat changed before its model could be updated.");
      const blocker = yield* busyBlocker({ records, chat }, probeRuntime);
      if (blocker !== null) return yield* new Y3BotsError({ code: "conflict", ...blocker });
      for (const id of [threadId, ...(yield* workerThreads)]) {
        const background = yield* orchestrator
          .getThreadRecords(id, ["turnItems", "providerThreads"], {
            turnItemTypes: ["command_execution", "dynamic_tool", "subagent"],
            turnItemStatuses: ["pending", "running", "waiting"],
          })
          .pipe(Effect.mapError(fault));
        if (
          pendingBackgroundTurnItems(background).length > 0 ||
          background.providerThreads.some(
            ({ pendingBackgroundTasks }) => pendingBackgroundTasks?.length,
          )
        )
          return yield* blocked("conflict", "provider_work_active");
      }
      const work = yield* sql`SELECT 1 FROM orchestration_v2_projection_provider_turns
        WHERE status IN ('pending', 'starting', 'running', 'waiting')
          AND (thread_id = ${threadId} OR thread_id IN (
            SELECT worker_thread_id FROM y3_bot_workers WHERE chat_id = ${chat.id}
          ))
        UNION ALL SELECT 1 FROM y3_bot_runs
        WHERE chat_id = ${chat.id} AND status IN ('queued', 'running', 'needs_you')
        UNION ALL SELECT 1 FROM y3_bot_workers
        WHERE chat_id = ${chat.id} AND status IN ('queued', 'running', 'needs_you') LIMIT 1`.pipe(
        Effect.mapError(fault),
      );
      if (work.length > 0 || shell.activityRunStatus != null || shell.status === "queued")
        return yield* blocked("conflict", "turn_active");
      return records;
    });
    const lastRunOrdinal = sql<{ ordinal: number }>`SELECT COALESCE(MAX(ordinal), 0) AS ordinal
      FROM orchestration_v2_projection_runs WHERE thread_id = ${threadId}`.pipe(
      Effect.map(([row]) => row?.ordinal ?? 0),
      Effect.mapError(fault),
    );
    return yield* orchestrator.withThreadAuthorityLocks(
      [threadId],
      bridge.withAuthorizationCommit(
        Effect.gen(function* () {
          yield* store.permissionEpoch(threadId);
          const { thread, providerSessions } = yield* ensureIdle(true);
          const selection = toModelSelection(model);
          const sameModel =
            modelSelectionsEqual(selection, thread.modelSelection) &&
            modelSelectionsEqual(selection, toModelSelection(chat.frozenModelSelection));
          if (modelOnly && sameModel) return { status: "already_current", chat } as const;
          const modes = yield* verify(thread);
          if (
            sameModel &&
            modes?.permissionCeiling === chat.permissionCeiling &&
            modes.runtimeMode === thread.runtimeMode &&
            modes.interactionMode === thread.interactionMode
          )
            return { status: "already_current", chat } as const;
          const lastRun = yield* lastRunOrdinal;
          const now = yield* DateTime.now;
          const commandId = CommandId.make(`y3-bot-model:${yield* random.uuidV4()}`);
          const updated = {
            ...chat,
            frozenModelSelection: model,
            permissionCeiling: modes?.permissionCeiling ?? chat.permissionCeiling,
            updatedAt: BotStore.nextBotUpdatedAt(chat.updatedAt, DateTime.formatIso(now)),
          };
          const policyChanged =
            modes !== undefined &&
            (updated.permissionCeiling !== chat.permissionCeiling ||
              modes.runtimeMode !== thread.runtimeMode ||
              modes.interactionMode !== thread.interactionMode);
          const teardown =
            policyChanged &&
            ((updated.permissionCeiling !== chat.permissionCeiling &&
              narrowerBotCeiling(chat.permissionCeiling, updated.permissionCeiling) ===
                updated.permissionCeiling) ||
              (modes.runtimeMode !== thread.runtimeMode &&
                narrowerBotCeiling(thread.runtimeMode, modes.runtimeMode) === modes.runtimeMode) ||
              (modes.interactionMode === "plan" && thread.interactionMode !== "plan"));
          const affected = policyChanged ? [threadId, ...(yield* workerThreads)] : [threadId];
          const events: OrchestrationV2DomainEvent[] = [
            {
              id: EventId.make(yield* random.uuidV4()),
              type:
                thread.providerInstanceId === selection.instanceId
                  ? "thread.model-selection-updated"
                  : "thread.provider-switched",
              threadId,
              providerInstanceId: selection.instanceId,
              occurredAt: now,
              payload: {
                ...thread,
                modelSelection: selection,
                runtimeMode: modes?.runtimeMode ?? thread.runtimeMode,
                interactionMode: modes?.interactionMode ?? thread.interactionMode,
                providerInstanceId: selection.instanceId,
                activeProviderThreadId: null,
                providerBindingBoundary: lastRun + 1,
                updatedAt: now,
              },
            },
          ];
          const effects: PendingOrchestrationEffectV2[] = [];
          for (const session of teardown ? [] : providerSessions) {
            events.push({
              id: EventId.make(yield* random.uuidV4()),
              type: "provider-session.detached",
              threadId,
              providerInstanceId: session.providerInstanceId,
              driver: session.driver,
              occurredAt: now,
              payload: {
                providerSessionId: session.id,
                detachedAt: now,
                reason: "Bot model changed",
              },
            });
            effects.push({
              id: `effect:${commandId}:provider-session.detach:${session.id}`,
              commandId,
              threadId,
              request: {
                type: "provider-session.detach",
                providerSessionId: session.id,
                revokeMcpCredential: true,
              },
            });
          }
          yield* ensureIdle(true);
          yield* Effect.gen(function* () {
            const result = yield* orchestrator
              .commitThreadAuthority({
                commandId,
                threadId,
                commandType: "y3-bots.model-migration",
                acceptedAt: now,
                events,
                effects,
                beforeCommit: Effect.gen(function* () {
                  const latest = yield* ensureIdle(false);
                  if (
                    !NodeUtil.isDeepStrictEqual(latest.thread, thread) ||
                    !NodeUtil.isDeepStrictEqual(latest.providerSessions, providerSessions) ||
                    (yield* lastRunOrdinal) !== lastRun
                  )
                    return yield* conflict("The thread changed before its model could be updated.");
                }),
                onAccepted: Effect.fn("BotAssignedThreads.commitRuntimePolicy")(function* () {
                  yield* store.updateChatRuntime(
                    updated,
                    updated.permissionCeiling !== chat.permissionCeiling,
                  );
                  if (policyChanged) {
                    for (const id of affected) yield* store.advancePermissionEpoch(id, teardown);
                    yield* store.revokeNativeMessages(chat.id);
                  }
                }),
              })
              .pipe(Effect.mapError(({ cause }) => (isY3BotsError(cause) ? cause : fault())));
            if (!result.committed) return yield* fault();
            for (const id of affected) yield* fenceMcp(id);
          }).pipe(Effect.uninterruptible);
          return {
            status: "synced",
            chat: updated,
            teardownThreads: teardown ? affected : [],
          } as const;
        }),
      ),
    );
  });

  const ineligibleReason = (state: State, at: DateTime.Utc) => {
    const {
      records: { thread },
      project,
    } = state;
    if (
      thread.deletedAt !== null ||
      thread.archivedAt !== null ||
      !project ||
      project.deletedAt !== null ||
      project.archivedAt !== null ||
      isBotBackingProjectId(thread.projectId)
    )
      return "inactive_project" as const;
    if (
      thread.linkOrigin ||
      thread.delegatedFrom ||
      thread.workflowRun ||
      thread.lineage.parentThreadId ||
      thread.lineage.sideChat
    )
      return "other_authority" as const;
    if (thread.guestShare && Date.parse(thread.guestShare.expiresAt) > DateTime.toEpochMillis(at))
      return "guest_link_open" as const;
    return null;
  };

  const candidate = Effect.fn("BotAssignedThreads.candidate")(function* (
    state: State,
    bot: BotRecord,
    requested?: BotPermissionCeiling,
  ) {
    const { thread } = state.records;
    if (
      bot.id === state.bot?.id ||
      bot.status !== "active" ||
      bot.hostEnvironmentId !== hostEnvironmentId
    )
      return;
    const model = bot.defaultModelSelection;
    if (
      !(yield* sessions.isModelAvailable(model)) ||
      !(yield* threads.isProviderInstanceEnabledForProject({
        projectId: thread.projectId,
        instanceId: model.providerInstanceId,
      }))
    )
      return;
    const provider = (yield* providers.getProviders).find(
      ({ instanceId }) => instanceId === model.providerInstanceId,
    );
    if (provider === undefined) return;
    const cap =
      state.authority.restore === null
        ? thread.runtimeMode
        : (yield* decodeRestore(state.authority.restore).pipe(Effect.mapError(fault))).runtimeMode;
    const policy = yield* bridge.permissions({
      bot,
      projectId: thread.projectId,
      ceiling: cap,
      runtimeMode: cap,
      threadOverrides: thread.toolOverrides,
    });
    const narrowed =
      requested === undefined ? policy.ceiling : narrowerBotCeiling(requested, policy.ceiling);
    const actualPolicy =
      narrowed === policy.ceiling
        ? policy
        : yield* bridge.permissions({
            bot,
            projectId: thread.projectId,
            ceiling: narrowed,
            runtimeMode: cap,
            threadOverrides: thread.toolOverrides,
          });
    const supported = yield* bridge.capability({
      model: toModelSelection(model),
      ceiling: actualPolicy.ceiling,
      mcpServers: actualPolicy.tools.mcpServers,
    });
    if (supported !== "supported") return;
    const preview: BotEligiblePreview = {
      botId: bot.id,
      botName: bot.name,
      role: bot.role,
      providerDriver: provider.driver,
      frozenModelSelection: model,
      effectiveCeiling: policy.ceiling,
      confirmationVersion: yield* encodeConfirmation([
        state.authority.epoch,
        bot.id,
        bot.authVersion,
        bot.updatedAt,
        model,
        policy.ceiling,
        policy.tools,
        provider.driver,
        thread.projectId,
        thread.worktreePath,
        thread.runtimeMode,
      ]).pipe(Effect.mapError(fault)),
    };
    return { preview, policy: actualPolicy };
  });

  const listEligibleBotsForProject = Effect.fn("BotAssignedThreads.listEligibleBotsForProject")(
    function* ({ threadId }: { readonly threadId: ThreadId }) {
      return yield* orchestrator.withThreadAuthorityLocks(
        [threadId],
        Effect.gen(function* () {
          const state = yield* readState(threadId);
          const eligibilityReasonCode = ineligibleReason(state, yield* DateTime.now);
          const busyReasonCode = (yield* busyBlocker(state, true))?.blockingReasonCode ?? null;
          const eligibleBots: BotEligiblePreview[] = [];
          if (busyReasonCode === null && eligibilityReasonCode === null)
            for (const bot of yield* store.list()) {
              const result = yield* candidate(state, bot);
              if (
                result !== undefined &&
                (yield* store.isProjectAuthorized(bot.id, state.records.thread.projectId))
              )
                eligibleBots.push(result.preview);
            }
          return {
            environmentId: hostEnvironmentId,
            threadId,
            authorityEpoch: state.authority.epoch,
            assignment: state.assignment,
            projectId: state.records.thread.projectId,
            busyReasonCode,
            eligibilityReasonCode,
            eligibleBots,
          };
        }),
      );
    },
  );

  const previewThreadAssignment = Effect.fn("BotAssignedThreads.previewThreadAssignment")(
    function* ({
      threadId,
    }: {
      threadId: ThreadId;
    }): Effect.fn.Return<BotPreviewThreadAssignmentResult, Y3BotsError> {
      return yield* orchestrator.withThreadAuthorityLocks(
        [threadId],
        Effect.gen(function* () {
          const state = yield* readState(threadId);
          const projectId = state.records.thread.projectId;
          const busyReasonCode = (yield* busyBlocker(state, true))?.blockingReasonCode ?? null;
          const eligibilityReasonCode = ineligibleReason(state, yield* DateTime.now);
          const candidates = yield* Effect.forEach(
            yield* store.list(),
            Effect.fnUntraced(function* (bot) {
              const identity = { botId: bot.id, botName: bot.name, role: bot.role };
              const blocked =
                eligibilityReasonCode ?? (busyReasonCode === null ? null : "thread_busy");
              if (blocked !== null)
                return {
                  ...identity,
                  ineligibleReason: blocked,
                  canAuthorizeProject: false,
                } as const;
              if (bot.status === "paused")
                return {
                  ...identity,
                  ineligibleReason: "paused",
                  canAuthorizeProject: false,
                } as const;
              if (bot.id === state.bot?.id)
                return {
                  ...identity,
                  ineligibleReason: "already_assigned",
                  canAuthorizeProject: false,
                } as const;
              const result = yield* candidate(state, bot);
              const authorized = yield* store.isProjectAuthorized(bot.id, projectId);
              if (!authorized)
                return {
                  ...identity,
                  ineligibleReason: "project_not_authorized",
                  canAuthorizeProject: true,
                  ...(result === undefined ? {} : { preview: result.preview }),
                } as const;
              if (result === undefined)
                return {
                  ...identity,
                  ineligibleReason: "provider_incompatible",
                  canAuthorizeProject: false,
                } as const;
              return {
                ...identity,
                ineligibleReason: null,
                canAuthorizeProject: false,
                preview: result.preview,
              } as const;
            }),
          );
          return {
            environmentId: hostEnvironmentId,
            threadId,
            authorityEpoch: state.authority.epoch,
            assignment: state.assignment,
            projectId,
            busyReasonCode,
            eligibilityReasonCode,
            candidates,
            eligibleBots: candidates.flatMap((row) =>
              row.ineligibleReason === null ? [row.preview] : [],
            ),
          };
        }),
      );
    },
  );

  const planChange = Effect.fn("BotAssignedThreads.planChange")(function* (
    state: State,
    target: Effect.Success<ReturnType<typeof candidate>>,
    commandId: CommandId,
    now: DateTime.Utc,
  ) {
    const { thread, providerSessions } = state.records;
    const epoch = state.authority.epoch + 1;
    const at = DateTime.formatIso(now);
    const restore =
      state.authority.restore ??
      (yield* encodeRestore({
        modelSelection: thread.modelSelection,
        runtimeMode: thread.runtimeMode,
        interactionMode: thread.interactionMode,
      }).pipe(Effect.mapError(fault)));
    const modes =
      target === undefined
        ? yield* decodeRestore(restore).pipe(Effect.mapError(fault))
        : {
            modelSelection: toModelSelection(target.preview.frozenModelSelection),
            runtimeMode: target.policy.runtimeMode,
            interactionMode: target.policy.readOnly ? ("plan" as const) : ("default" as const),
          };
    const [lastRun] = yield* sql<{ ordinal: number }>`SELECT COALESCE(MAX(ordinal), 0) AS ordinal
      FROM orchestration_v2_projection_runs WHERE thread_id = ${thread.id}`.pipe(
      Effect.mapError(fault),
    );
    const chat =
      target === undefined
        ? undefined
        : {
            id: BotChatId.make(yield* random.uuidV4()),
            botId: target.preview.botId,
            kind: "assigned" as const,
            threadId: thread.id,
            projectId: thread.projectId,
            title: thread.title.slice(0, 200),
            workspaceLabel: thread.worktreePath ?? state.project?.workspaceRoot ?? "",
            authorityEpoch: epoch,
            frozenModelSelection: target.preview.frozenModelSelection,
            permissionCeiling: target.policy.ceiling,
            status: "active" as const,
            lastReadAt: at,
            revocationGeneration: 0,
            createdAt: at,
            updatedAt: at,
            archivedAt: null,
          };
    const result: BotThreadAuthority = {
      environmentId: hostEnvironmentId,
      threadId: thread.id,
      authorityEpoch: epoch,
      assignment:
        target === undefined || chat === undefined
          ? null
          : {
              environmentId: hostEnvironmentId,
              threadId: thread.id,
              authorityEpoch: epoch,
              botId: chat.botId,
              chatId: chat.id,
              botName: target.preview.botName,
            },
    };
    const events: OrchestrationV2DomainEvent[] = [
      {
        id: EventId.make(yield* random.uuidV4()),
        type: "thread.metadata-updated",
        threadId: thread.id,
        occurredAt: now,
        payload: {
          ...thread,
          ...modes,
          providerInstanceId: modes.modelSelection.instanceId,
          activeProviderThreadId: null,
          authorityEpoch: epoch,
          botAssigned: result.assignment !== null,
          authorityProviderBoundary: (lastRun?.ordinal ?? 0) + 1,
          updatedAt: now,
        },
      },
    ];
    const effects: PendingOrchestrationEffectV2[] = [];
    for (const session of providerSessions) {
      events.push({
        id: EventId.make(yield* random.uuidV4()),
        type: "provider-session.detached",
        threadId: thread.id,
        occurredAt: now,
        payload: {
          providerSessionId: session.id,
          detachedAt: now,
          reason: "Thread authority changed",
        },
      });
      effects.push({
        id: `effect:${commandId}:authority-detach:${thread.id}:${session.id}`,
        commandId,
        threadId: thread.id,
        request: {
          type: "provider-session.detach",
          providerSessionId: session.id,
          revokeMcpCredential: true,
        },
      });
    }
    const persist = Effect.gen(function* () {
      if (state.chat !== undefined) {
        yield* store.revokeNativeMessages(state.chat.id);
        yield* workers.revokeChatWorkers(state.chat.id);
        yield* store.updateChat({
          ...state.chat,
          status: "archived",
          archivedAt: at,
          detachedAt: at,
          updatedAt: at,
        });
      }
      if (chat !== undefined) yield* store.insertChat(chat);
      yield* store.saveAuthority(thread.id, epoch, target === undefined ? null : restore);
    });
    return { result, events, effects, persist };
  });
  type Plan = Effect.Success<ReturnType<typeof planChange>>;

  const commit = Effect.fn("BotAssignedThreads.commit")(function* (
    plans: readonly Plan[],
    commandId: CommandId,
    at: DateTime.Utc,
    persist: Effect.Effect<void, Y3BotsError>,
    deleting = false,
  ) {
    const first = plans[0];
    if (first === undefined) return yield* persist;
    const committed = yield* orchestrator
      .commitThreadAuthority({
        commandId,
        threadId: first.result.threadId,
        commandType: "y3-bots.thread-authority",
        acceptedAt: at,
        events: plans.flatMap(({ events }) => events),
        effects: plans.flatMap(({ effects }) => effects),
        beforeCommit: Effect.forEach(
          plans,
          ({ result }) =>
            Effect.gen(function* () {
              const state = yield* readState(result.threadId);
              const blocker = yield* busyBlocker(state, false, deleting);
              if (blocker !== null) return yield* new Y3BotsError({ code: "conflict", ...blocker });
              if (state.authority.epoch + 1 !== result.authorityEpoch)
                return yield* conflict("Thread authority changed.");
              if (result.assignment !== null) {
                const reason = ineligibleReason(state, at);
                if (reason !== null) return yield* blocked("forbidden", reason);
              }
            }),
          { discard: true },
        ),
        onAccepted: () =>
          Effect.forEach(plans, (plan) => plan.persist, { discard: true }).pipe(
            Effect.andThen(persist),
          ),
      })
      .pipe(Effect.mapError(() => conflict("Thread authority could not be changed.")));
    if (!committed.committed) return yield* conflict("Thread authority changed.");
  });

  const change = Effect.fn("BotAssignedThreads.changeThreadAuthority")(function* (
    input: BotAssignThreadInput | BotUnassignThreadInput | BotTransferThreadInput,
  ) {
    const { threadId, clientRequestId } = input;
    const fingerprint = changeInput(input);
    return yield* orchestrator.withThreadAuthorityLocks(
      [threadId],
      bridge.withAuthorizationCommit(
        Effect.gen(function* () {
          const receipt = yield* store.authorityReceipt(threadId, clientRequestId);
          if (receipt !== undefined) {
            if (receipt.input !== fingerprint)
              return yield* conflict(
                "This request ID was already used for a different authority change.",
              );
            const result = yield* decodeReceipt(receipt.result).pipe(Effect.mapError(fault));
            return { result, replayed: true };
          }
          const state = yield* readState(threadId);
          const at = yield* DateTime.now;
          if (
            state.authority.epoch !== input.expectedAuthorityEpoch ||
            (state.chat?.id ?? null) !== ("expectedChatId" in input ? input.expectedChatId : null)
          ) {
            return yield* conflict("Thread authority changed.");
          }
          const blocker = yield* busyBlocker(state, true);
          if (blocker !== null) return yield* new Y3BotsError({ code: "conflict", ...blocker });
          let target: Effect.Success<ReturnType<typeof candidate>> = undefined;
          let authorize = Effect.void as Effect.Effect<void, Y3BotsError>;
          if ("expectedConfirmationVersion" in input) {
            const reason = ineligibleReason(state, at);
            if (reason !== null) return yield* blocked("forbidden", reason);
            const bot = yield* store.find("botId" in input ? input.botId : input.targetBotId);
            const { thread } = state.records;
            const projectId = thread.projectId;
            yield* bridge.assertWorkspaceActionAllowed({
              action: "scripts",
              projectId,
              cwd: thread.worktreePath ?? state.project?.workspaceRoot,
            });
            if (bot !== undefined && !(yield* store.isProjectAuthorized(bot.id, projectId))) {
              if (!("authorizeProject" in input) || input.authorizeProject !== true)
                return yield* new Y3BotsError({
                  code: "forbidden",
                  botId: bot.id,
                  authorizationReason: "project_not_authorized",
                });
              authorize = store
                .authorizeProject(bot.id, projectId, DateTime.formatIso(at))
                .pipe(Effect.asVoid);
            }
            target = bot === undefined ? undefined : yield* candidate(state, bot, input.ceiling);
            if (target === undefined)
              return yield* new Y3BotsError({
                code: "forbidden",
                detail: "This Bot is no longer eligible for the thread.",
              });
            if (target.preview.confirmationVersion !== input.expectedConfirmationVersion)
              return yield* new Y3BotsError({ code: "confirmation_mismatch" });
          }
          const commandId = CommandId.make(`y3-bot-authority:${yield* random.uuidV4()}`);
          const plan = yield* planChange(state, target, commandId, at);
          yield* commit(
            [plan],
            commandId,
            at,
            authorize.pipe(
              Effect.andThen(
                store.insertAuthorityReceipt(
                  threadId,
                  clientRequestId,
                  fingerprint,
                  yield* encodeReceipt(plan.result).pipe(Effect.mapError(fault)),
                ),
              ),
            ),
          );
          return { result: plan.result, previousBotId: state.chat?.botId, replayed: false };
        }),
      ),
    );
  });

  const detachForDelete = Effect.fn("BotAssignedThreads.detachForDelete")(function* (
    botId: BotId,
    persistDeletionGuard: Effect.Effect<void, Y3BotsError>,
    projectId?: ProjectId,
  ) {
    const ids = (yield* store.listChats(botId))
      .filter(
        (chat) =>
          chat.kind === "assigned" &&
          chat.detachedAt === undefined &&
          (projectId === undefined || chat.projectId === projectId),
      )
      .map(({ threadId }) => threadId);
    return yield* orchestrator.withThreadAuthorityLocks(
      ids,
      bridge.withAuthorizationCommit(
        Effect.gen(function* () {
          const commandId = CommandId.make(`y3-bot-delete-detach:${yield* random.uuidV4()}`);
          const at = yield* DateTime.now;
          const plans: Plan[] = [];
          for (const id of ids) {
            const state = yield* readState(id);
            if (
              state.chat?.kind !== "assigned" ||
              state.chat.botId !== botId ||
              state.authority.restore === null
            )
              return yield* conflict("Thread authority changed.");
            const blocker = yield* busyBlocker(state, true, true);
            if (blocker !== null) return yield* new Y3BotsError({ code: "conflict", ...blocker });
            plans.push(yield* planChange(state, undefined, commandId, at));
          }
          yield* commit(plans, commandId, at, persistDeletionGuard, true);
          return plans.map(({ result }) => result) satisfies NonNullable<
            BotIndexDelta["authorityChanges"]
          >;
        }),
      ),
    );
  });

  return {
    listEligibleBotsForProject,
    previewThreadAssignment,
    change,
    detachForDelete,
    migrateIdleModel,
  };
});
