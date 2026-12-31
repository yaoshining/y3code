import { createMemoryHistory } from "@tanstack/react-router";
import { AuthSettingsWriteScope, AuthStandardClientScopes } from "@t3tools/contracts/auth";
import {
  BOT_BACKING_PROJECT_PREFIX,
  BotAutomationId,
  BotChatId,
  BotOccurrenceId,
  BotRunId,
  BotWorkerId,
  Y3BotsError,
  Y3_BOTS_WS_METHODS as methods,
  type BotAutomation,
  type BotChat,
  type BotChatDeletePreview,
  type BotChatDeletionReport,
  type BotDeleteChatInput,
  type BotDetail,
  type BotJobSessionSummary,
  type BotJobHostGrantSummary,
  type BotGetChatDeletionReportInput,
  type BotIndexEvent,
  type BotMigrateChatRuntimeInput,
  type BotRenameChatInput,
  type BotRetryMcpRuntimeInput,
  type BotThreadAssignment,
  type BotRunSummary,
  type BotWorker,
} from "@t3tools/contracts/y3Bots";
import { BotId } from "@t3tools/contracts/botIds";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Cause from "effect/Cause";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { mSource } from "gt-react";
import { createAssignedModelMenu } from "./BotThreadAssignmentDialog";
import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import { deadlineStore, recordServerClock } from "@t3tools/client-runtime/clock";
import {
  BearerConnectionRegistration,
  BearerConnectionTarget,
  BearerConnectionProfile,
  BearerConnectionCredential,
} from "@t3tools/client-runtime/connection";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import { environmentCatalog } from "~/connection/catalog";
import "~/index.css";
import { AppRoot } from "~/AppRoot";
import "~/components/ChatView";
import { toastManager } from "~/components/ui/toast";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { getRouter } from "~/router";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { environmentSession } from "~/state/session";
import { useComposerDraftStore } from "~/composerDraftStore";
import { readProjects, readThreadShell } from "~/state/entities";
import { openCommandPalette } from "~/commandPaletteBus";
import { refreshArchivedThreadsForEnvironment } from "~/lib/archivedThreadsState";
import { useThreadSelectionStore } from "~/threadSelectionStore";
import { readBotThreadAuthority, readGenericThreadDeleteBlock, y3Bots } from "./state";
import {
  CODEX_PROVIDER,
  ENVIRONMENT_ID,
  PROJECT_ID,
  answerRpc,
  deleteFakeThread,
  dispatchedCommands,
  installFakeEnvironment,
  installFakePeerEnvironment,
  publishFakeThread,
  threadWithHistory,
  type FakeDriver,
} from "../../test/fakeEnvironment";
import { act, fakeTimers, render } from "../../test/render";

// oxlint-disable-next-line t3code/no-mock-soup-in-tests -- Render the real app above an in-process environment.
vi.mock("../../../../packages/client-runtime/src/connection/driver.ts", async (importOriginal) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

const at = "2026-01-01T00:00:00.000Z";
const botId = BotId.make("lifecycle-bot");
const homeId = BotChatId.make("lifecycle-home");
const jobId = BotChatId.make("lifecycle-job");
const assignedId = BotChatId.make("lifecycle-assigned");
const automationId = BotAutomationId.make("lifecycle-automation");
const runId = BotRunId.make("lifecycle-run");
const route = `/bots/${ENVIRONMENT_ID}/${botId}`;
const worktreePath = "/workspace/render/.worktrees/job";
const homeThread = { ...threadWithHistory(`y3-bot-${homeId}`, 0), title: "Home Chat" };
const jobThreadWithoutWorktree = {
  ...threadWithHistory(`y3-bot-${jobId}`, 0),
  title: "Inbox triage",
};
const jobThread = { ...jobThreadWithoutWorktree, worktreePath };
const workerThread = {
  ...threadWithHistory("y3-bot-worker-lifecycle", 1),
  title: "Lifecycle Worker",
};
const workerId = BotWorkerId.make("lifecycle-worker");
const gatewayMessage = "The built-in Bot MCP gateway is unavailable.";
const gatewayOutage = {
  serverName: "t3-code",
  status: "unavailable",
  reason: "protocol_error",
  retryable: false,
  isBuiltinGateway: true,
  checkedAt: at,
} as const;
const assignedThread = {
  ...threadWithHistory("lifecycle-ordinary", 0),
  title: "Ordinary project thread",
  authorityEpoch: 1,
  botAssigned: true,
};
const secondJobId = BotChatId.make("second-lifecycle-job");
const secondJobThread = threadWithHistory("y3-bot-second-lifecycle-job", 0);
const ordinary = {
  ...threadWithHistory("lifecycle-finished", 1),
  title: "Finished project thread",
};
const secondOrdinary = {
  ...threadWithHistory("lifecycle-second", 1),
  title: "Second project thread",
};
const archived = {
  ...threadWithHistory("lifecycle-archived", 1),
  title: "Archived project thread",
  archived: true,
} as const;
const archivedJob = {
  ...threadWithHistory("y3-bot-archived-job", 1),
  title: "Archived Bot job",
  archived: true,
} as const;
const archivedAssigned = {
  ...threadWithHistory("lifecycle-archived-assigned", 1),
  title: "Archived assigned thread",
  archived: true,
  botAssigned: true,
} as const;
const jobRef = { environmentId: ENVIRONMENT_ID, threadId: jobThread.id };
const assignedRef = { environmentId: ENVIRONMENT_ID, threadId: assignedThread.id };
const button = (name: string) => page.getByRole("button", { name, exact: true });
const heading = (name: string) => page.getByRole("heading", { name, exact: true, level: 1 });
const history = page.getByRole("dialog", { name: "Chat history" });
const includes = (pattern: string) => page.getByText(pattern, { exact: true });

const codey = {
  ...CODEX_PROVIDER,
  instanceId: ProviderInstanceId.make("job-codey"),
  driver: "codey",
  displayName: "Codey",
  botCapabilities: {
    readOnlySandbox: "supported",
    mcpIsolation: "gateway_only",
    skillsIsolation: "allowlist_only",
    strictHostAccess: {
      protocolVersion: 4,
      accessScope: "host",
      permissionSemantics: "host_full_access",
      mcpIsolation: "gateway_only",
      skillsIsolation: "allowlist_only",
      status: "supported",
      platform: "darwin",
      backend: "darwin-host-managed",
      runtimeModes: ["full-access"],
      hostNetwork: "allow",
      localDevices: "allow",
      reasons: [],
    },
  },
} as const;
const jobCodeyModel = { instanceId: codey.instanceId, model: CODEX_PROVIDER.models[0]!.slug };

async function setup(
  stack: AsyncDisposableStack,
  start: "home" | "job" | "direct-job" | "cold-assigned" | "cold-ordinary" | "cold-archive",
  withReports = false,
  differentDefault = false,
  options: {
    secondJob?: boolean;
    detailReady?: Promise<void>;
    hostScope?: boolean;
    jobHostProvider?: "supported" | "offline";
    privateJob?: boolean;
    unrelatedBot?: boolean;
    detailFailure?: Y3BotsError["code"] | undefined;
    indexFailure?: Y3BotsError["code"] | undefined;
    worker?: boolean;
    jobHistory?: boolean;
  } = {},
) {
  const coldStart = start.startsWith("cold-");
  const backingProjectId = options.privateJob
    ? ProjectId.make(`${BOT_BACKING_PROJECT_PREFIX}${botId}`)
    : undefined;
  const jobHistory = options.jobHistory ? threadWithHistory(jobThread.id, 1) : jobThread;
  const jobFixture = {
    ...jobHistory,
    ...(backingProjectId
      ? { ...jobThreadWithoutWorktree, projectId: backingProjectId }
      : jobThread),
    items: jobHistory.items,
    runs: jobHistory.runs,
    ...(options.jobHostProvider ? { modelSelection: jobCodeyModel } : {}),
  };
  let settingsWrite = true;
  const { innerWidth, innerHeight } = window;
  stack.defer(() => page.viewport(innerWidth, innerHeight));
  await page.viewport(1250, 960);
  const toasts = vi.spyOn(toastManager, "add");
  stack.defer(() => {
    for (const result of toasts.mock.results)
      if (result.type === "return") toastManager.close(result.value);
    toasts.mockRestore();
  });
  stack.use(
    installFakeEnvironment(
      [
        homeThread,
        jobFixture,
        ...(options.worker ? [workerThread] : []),
        ...(options.secondJob ? [secondJobThread] : []),
        start === "cold-assigned" ? { ...assignedThread, botAssigned: false } : assignedThread,
        ordinary,
        secondOrdinary,
        archived,
        archivedJob,
        archivedAssigned,
      ],
      {
        botsEnabled: true,
        acceptCommands: true,
        ...(backingProjectId
          ? { extraProjects: [{ id: backingProjectId, title: "Lifecycle private workspace" }] }
          : {}),
        ...(options.jobHostProvider ? { settings: { mcpGatewayEnabled: true } } : {}),
        sessionScopes: () =>
          AuthStandardClientScopes.filter(
            (scope) => settingsWrite || scope !== AuthSettingsWriteScope,
          ),
        providers: [
          {
            ...CODEX_PROVIDER,
            botCapabilities: {
              readOnlySandbox: "supported",
              mcpIsolation: "gateway_only",
              skillsIsolation: "allowlist_only",
            },
          },
          ...(options.jobHostProvider
            ? [
                {
                  ...codey,
                  ...(options.jobHostProvider === "offline"
                    ? { status: "error" as const, installed: false }
                    : {}),
                },
              ]
            : []),
        ],
      },
    ),
  );
  const model = {
    providerInstanceId: homeThread.modelSelection!.instanceId,
    model: homeThread.modelSelection!.model,
  };
  const home: BotChat = {
    id: homeId,
    botId,
    kind: "home",
    title: homeThread.title,
    threadId: homeThread.id,
    workspaceLabel: "Bot Home",
    frozenModelSelection: model,
    permissionCeiling: "read-only",
    status: "active",
    createdAt: at,
    updatedAt: at,
    archivedAt: null,
  };
  const job: BotChat = {
    ...home,
    id: jobId,
    kind: "job",
    title: jobThread.title,
    threadId: jobThread.id,
    projectId: backingProjectId ?? PROJECT_ID,
    workspaceLabel: options.privateJob ? "Bot Home" : "render",
    ...(options.jobHostProvider
      ? {
          frozenModelSelection: {
            providerInstanceId: jobCodeyModel.instanceId,
            model: jobCodeyModel.model,
          },
          permissionCeiling: "full-access" as const,
        }
      : {}),
  };
  const assigned: BotChat = {
    ...job,
    kind: "assigned",
    id: assignedId,
    title: assignedThread.title,
    threadId: assignedThread.id,
    authorityEpoch: 1,
  };
  const schedule: BotAutomation = {
    id: automationId,
    botId,
    name: "Daily triage",
    prompt: "Triage",
    scheduleKind: "recurring",
    schedule: { type: "interval", everyMs: 3_600_000 },
    timezone: "UTC",
    enabled: true,
    destination: { type: "job_chat", jobChatId: jobId },
    offlinePolicy: "skip",
    bounds: { maxTurns: 5, maxElapsedMs: 60_000, maxConcurrentWorkers: 1, maxQueueDepth: 2 },
    createdAt: at,
    updatedAt: at,
    nextRunAt: at,
    lastRunAt: null,
    lastRunStatus: null,
  };
  const coordinated: BotRunSummary = {
    id: runId,
    botId,
    chatId: jobId,
    targetThreadId: jobThread.id,
    triggerKind: "manual",
    source: "coordinator",
    occurrenceId: BotOccurrenceId.make("triage"),
    title: job.title,
    status: "completed",
    waitingReason: null,
    resultSummary: "Coordinator task result",
    errorMessage: null,
    startedAt: at,
    finishedAt: at,
    createdAt: at,
    updatedAt: at,
  };
  let detail: BotDetail = {
    bot: {
      id: botId,
      homeChatId: homeId,
      ...(backingProjectId ? { backingProjectId } : {}),
      accessScope: options.hostScope ? "host" : "workspace",
      accessScopeEpoch: options.hostScope ? 1 : 0,
      effectiveAccessScope: options.hostScope ? "unsupported" : "workspace",
      hostEnvironmentId: ENVIRONMENT_ID,
      name: "Lifecycle Bot",
      avatar: { kind: "emoji", emoji: "🤖" },
      defaultModelSelection: differentDefault
        ? { ...model, options: [{ id: "reasoningEffort", value: "high" }] }
        : model,
      workspaceMode: "isolated",
      status: "active",
      role: "",
      enabledSkills: [],
      enabledMcpServers: [],
      permissionCeiling: options.jobHostProvider ? "full-access" : "read-only",
      authVersion: 0,
      createdAt: at,
      updatedAt: at,
    },
    chats: [
      home,
      job,
      assigned,
      ...(options.secondJob
        ? [
            {
              ...job,
              id: secondJobId,
              threadId: secondJobThread.id,
              title: secondJobThread.title,
              projectId: PROJECT_ID,
              workspaceLabel: "render",
            },
          ]
        : []),
    ],
    authorizedProjectIds: [PROJECT_ID],
    workers: options.worker
      ? [
          {
            id: workerId,
            botId,
            chatId: job.id,
            originThreadId: job.threadId,
            workerThreadId: workerThread.id,
            title: workerThread.title,
            ...model,
            worktreePath: null,
            taskId: null,
            branch: null,
            prUrl: null,
            permissionCeiling: "read-only",
            status: "completed",
            waitingReason: null,
            summary: null,
            reportedBackAt: null,
            createdAt: at,
            updatedAt: at,
          } satisfies BotWorker,
        ]
      : [],
    items: [],
    memoryFiles: [],
    automations: [schedule],
    ...(withReports
      ? {
          homeJobReports: (
            [
              ["completed", "Job digest done", "03"],
              ["needs_you", "Job needs your approval", "02"],
              ["failed", "Job digest failed", "01"],
              ["failed", "Job access revoked", "00", "authorization_revoked"],
            ] as const
          ).map(([eventKind, summary, seconds, blockedReason]) => ({
            reportId: seconds,
            botId,
            jobChatId: jobId,
            jobTitle: job.title,
            projectId: PROJECT_ID,
            runId,
            eventKind,
            ...(blockedReason == null ? {} : { blockedReason }),
            summary,
            createdAt: `2026-01-01T00:00:${seconds}.000Z`,
          })),
        }
      : {}),
  };
  let summary = {
    ...detail.bot,
    authorizedProjectIds: [PROJECT_ID],
    latestMessagePreview: null,
    latestActivityAt: null,
    needsYouCount: 0,
    unreadCount: 0,
    activeRunCount: 0,
    runState: "idle" as const,
  };
  const unrelatedBot = {
    ...summary,
    id: BotId.make("unrelated-bot"),
    name: "Unrelated Bot",
    homeChatId: BotChatId.make("unrelated-home"),
    backingProjectId: ProjectId.make(`${BOT_BACKING_PROJECT_PREFIX}unrelated-bot`),
    authorizedProjectIds: [ProjectId.make("unrelated-project")],
  };
  const summaries = () => (options.unrelatedBot ? [unrelatedBot, summary] : [summary]);
  let revision = 0;
  let emit: ((event: BotIndexEvent) => void) | undefined;
  let failIndex: (() => void) | undefined;
  const indexReady = Promise.withResolvers<void>();
  const retryReady = Promise.withResolvers<void>();
  let subscriptions = 0;
  const sendIndex = (additional?: BotThreadAssignment) =>
    emit?.({
      type: "snapshot",
      revision,
      bots: summaries(),
      assignments: [
        { ...assignedRef, authorityEpoch: 1, botId, botName: summary.name, chatId: assignedId },
        ...(additional ? [additional] : []),
      ],
    });
  const publish = () =>
    emit?.({ type: "delta", fromRevision: revision++, revision, upserted: [summary], removed: [] });
  stack.use(
    answerRpc(methods.subscribeIndex, () =>
      Stream.callback<BotIndexEvent, Y3BotsError>((queue) =>
        Effect.sync(() => {
          emit = (event) => {
            Queue.offerUnsafe(queue, event);
          };
          failIndex = () => {
            Queue.failCauseUnsafe(
              queue,
              Cause.fail(new Y3BotsError({ code: options.indexFailure ?? "internal" })),
            );
          };
          if (subscriptions++ === 0) {
            indexReady.resolve();
            if (options.indexFailure) {
              failIndex();
              return;
            }
          } else retryReady.resolve();
          if (!coldStart) sendIndex();
        }),
      ),
    ),
  );
  const rename = vi.fn((input: BotRenameChatInput): Effect.Effect<BotChat, Y3BotsError> =>
    Effect.sync(() => {
      const renamed = updateJob({ title: input.title });
      publishFakeThread({ ...jobFixture, title: input.title });
      return renamed;
    }),
  );
  function updateJob(patch: Partial<BotChat>) {
    const next = { ...detail.chats.find(({ id }) => id === jobId)!, ...patch };
    detail = {
      ...detail,
      chats: detail.chats.map((chat) => (chat.id === jobId ? next : chat)),
      ...(patch.status === "archived" ? { automations: [{ ...schedule, enabled: false }] } : {}),
    };
    publish();
    return next;
  }
  function deleteJob() {
    detail = {
      ...detail,
      chats: detail.chats.filter(({ id }) => id !== jobId),
      automations: [
        { ...schedule, enabled: false, needsRetarget: true, destination: { type: "job_chat" } },
      ],
    };
    publish();
  }
  const preserve = {
    path: worktreePath,
    reasons: ["dirty", "unpushed_commits", "unmerged_or_unverified", "shared_reference"],
  };
  let version = 1;
  const preview = vi.fn((): Effect.Effect<BotChatDeletePreview> =>
    Effect.sync(() => ({
      botId,
      chatId: jobId,
      disposition: "deletable",
      impactVersion: `impact-${version}`,
      activeRuns: version,
      queuedMessages: 3,
      workers: 2,
      automations: 1,
      worktrees: [
        { ...preserve, disposition: "preserve" },
        { path: "/workspace/render/.worktrees/clean", reasons: [], disposition: "reclaimable" },
      ],
    })),
  );
  const report: BotChatDeletionReport = {
    botId,
    chatId: jobId,
    deletionId: "report-1",
    status: "completed",
    preservedWorktrees: [preserve],
    completedSteps: [],
    updatedAt: at,
  };
  const remove = vi.fn((input: BotDeleteChatInput) =>
    Effect.gen(function* () {
      expect(input.impactVersion).toBe(`impact-${version}`);
      if (version++ === 1) return yield* new Y3BotsError({ code: "impact_changed", botId });
      deleteJob();
      return report;
    }),
  );
  const readReport = vi.fn((input: BotGetChatDeletionReportInput) =>
    Effect.succeed(
      input.deletionId === report.deletionId
        ? {
            ...report,
            preservedWorktrees: [
              ...report.preservedWorktrees,
              { path: "/workspace/render/.worktrees/rechecked", reasons: ["shared_reference"] },
            ],
          }
        : null,
    ),
  );
  let migrationBlock: "turn_active" | "runtime_request_pending" | null = null;
  let publishMigratedShell: (() => void) | undefined;
  const migrate = vi.fn((input: BotMigrateChatRuntimeInput) =>
    Effect.gen(function* () {
      if (migrationBlock !== null)
        return yield* new Y3BotsError({
          code: "invalid_transition",
          blockingReasonCode: migrationBlock,
          ...(migrationBlock === "turn_active" ? { detail: "Private server details" } : {}),
        });
      const current = detail.chats.find(({ id }) => id === input.chatId)!;
      const selection = input.useBotDefault
        ? detail.bot.defaultModelSelection
        : input.modelSelection!;
      const next: BotChat = {
        ...current,
        frozenModelSelection: selection,
        updatedAt: "2026-01-01T00:00:01.000Z",
      };
      detail = {
        ...detail,
        chats: detail.chats.map((chat) => (chat.id === next.id ? next : chat)),
      };
      publish();
      publishMigratedShell = () =>
        publishFakeThread({
          ...(next.kind === "assigned" ? assignedThread : jobFixture),
          modelSelection: {
            instanceId: selection.providerInstanceId,
            model: selection.model,
            ...(selection.options ? { options: selection.options } : {}),
          },
        });
      return next;
    }),
  );
  let detailHold: Promise<void> | undefined = options.detailReady;
  let detailFailure = options.detailFailure;
  function updateSessions(jobSessions: readonly BotJobSessionSummary[], publishChange = true) {
    detail = { ...detail, jobSessions };
    if (publishChange) publish();
  }
  const send = vi.fn(() => Effect.die("A passive report must not send a prompt"));
  stack.use(answerRpc(methods.migrateChatRuntime, migrate));
  const getDetail = vi.fn(({ botId: requestedBotId }: { botId: BotId }) =>
    Effect.suspend(() => {
      if (requestedBotId === botId && detailFailure) {
        return Effect.fail(new Y3BotsError({ code: detailFailure }));
      }
      return Effect.promise(async () => {
        if (options.unrelatedBot && requestedBotId === unrelatedBot.id) {
          return {
            ...detail,
            bot: unrelatedBot,
            chats: [],
            authorizedProjectIds: unrelatedBot.authorizedProjectIds,
          };
        }
        await detailHold;
        return detail;
      });
    }),
  );
  function replaceMcpStatus(status: NonNullable<BotDetail["mcpRuntimeStatus"]>) {
    detail = { ...detail, mcpRuntimeStatus: status };
  }
  const retryMcp = vi.fn(({ serverName }: BotRetryMcpRuntimeInput) =>
    Effect.sync(() => {
      replaceMcpStatus(
        detail.mcpRuntimeStatus?.filter((server) => server.serverName !== serverName) ?? [],
      );
    }),
  );
  stack.use(answerRpc(methods.get, getDetail));
  stack.use(answerRpc(methods.retryMcpRuntime, retryMcp));
  stack.use(answerRpc(methods.list, () => Effect.succeed({ revision, bots: summaries() })));
  stack.use(answerRpc(methods.listRuns, () => Effect.succeed({ items: [], nextCursor: null })));
  stack.use(
    answerRpc(methods.listTasks, () =>
      Effect.succeed({ items: [{ kind: "run", run: coordinated }], nextCursor: null }),
    ),
  );
  stack.use(answerRpc(methods.markChatRead, () => Effect.undefined));
  stack.use(answerRpc(methods.sendChatMessage, send));
  stack.use(answerRpc(methods.renameChat, rename));
  stack.use(
    answerRpc(methods.archiveChat, () =>
      Effect.sync(() => {
        return updateJob({ status: "archived", archivedAt: at });
      }),
    ),
  );
  stack.use(
    answerRpc(methods.restoreChat, () =>
      Effect.sync(() => updateJob({ status: "active", archivedAt: null })),
    ),
  );
  stack.use(answerRpc(methods.previewDeleteChat, preview));
  stack.use(answerRpc(methods.deleteChat, remove));
  stack.use(answerRpc(methods.getChatDeletionReport, readReport));
  __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, onboardingCompletedAt: at });
  const router = getRouter(
    createMemoryHistory({
      initialEntries: [
        start === "cold-assigned"
          ? `/${ENVIRONMENT_ID}/${assignedThread.id}`
          : start === "cold-ordinary"
            ? `/${ENVIRONMENT_ID}/${ordinary.id}`
            : start === "cold-archive"
              ? `/settings/archived?machine=${ENVIRONMENT_ID}`
              : start === "direct-job"
                ? `/${ENVIRONMENT_ID}/${jobThread.id}`
                : start === "job"
                  ? `${route}?chat=${jobId}`
                  : route,
      ],
    }),
  );
  await router.load();
  return {
    router,
    rename,
    remove,
    preview,
    readReport,
    send,
    report,
    getDetail,
    retryMcp,
    updateMcpStatus(status: NonNullable<BotDetail["mcpRuntimeStatus"]>) {
      replaceMcpStatus(status);
      publish();
    },
    setDetailAvailable() {
      detailFailure = undefined;
    },
    deleteJob,
    updateJob,
    updateSessions,
    updateBot(patch: Partial<BotDetail["bot"]>) {
      detail = { ...detail, bot: { ...detail.bot, ...patch } };
      summary = { ...summary, ...patch };
      publish();
    },
    job,
    holdDetail(value: Promise<void> | undefined) {
      detailHold = value;
    },
    replaceAssignment(patch: Partial<BotChat>) {
      const next = { ...detail.chats.find(({ kind }) => kind === "assigned")!, ...patch };
      detail = {
        ...detail,
        chats: detail.chats.map((chat) => (chat.kind === "assigned" ? next : chat)),
      };
      if (patch.authorityEpoch !== undefined) {
        const authorityEpoch = patch.authorityEpoch;
        emit?.({
          type: "delta",
          fromRevision: revision++,
          revision,
          upserted: [],
          removed: [],
          authorityChanges: [
            {
              ...assignedRef,
              authorityEpoch,
              assignment: {
                ...assignedRef,
                authorityEpoch,
                botId,
                botName: summary.name,
                chatId: next.id,
              },
            },
          ],
        });
        publishFakeThread({ ...assignedThread, authorityEpoch });
      } else publish();
    },
    sendIndex,
    failIndex: () => failIndex?.(),
    indexReady: indexReady.promise,
    retryReady: retryReady.promise,
    migrate,
    setMigrationBlock: (value: typeof migrationBlock) => {
      migrationBlock = value;
    },
    publishMigratedShell: () => publishMigratedShell?.(),
    updateSettingsWrite(allowed: boolean) {
      settingsWrite = allowed;
      appAtomRegistry.refresh(environmentSession.sessionStateAtom(ENVIRONMENT_ID));
    },
  };
}

async function jobAction(name: string, fromHistory = false) {
  await (fromHistory ? history : page).getByRole("button", { name: "Job Chat actions" }).click();
  await page.getByRole("menuitem", { name, exact: true }).click();
}

function jobSession(chat: BotChat, patch?: Partial<BotJobSessionSummary>): BotJobSessionSummary {
  return {
    chatId: chat.id,
    threadId: chat.threadId,
    title: chat.title,
    workspaceMode: "bot_workspace",
    controlState: "open",
    controlGeneration: 2,
    drainPending: false,
    status: "idle",
    pendingRequestCount: 0,
    activeWorkerCount: 0,
    totalWorkerCount: 0,
    permissions: {
      botPermissionCeiling: "full-access",
      chatPermissionCeiling: "full-access",
      effectiveExecutionPermission: "full-access",
      interactionMode: "default",
      effectiveAccessScope: "workspace",
    },
    updatedAt: at,
    archivedAt: null,
    ...patch,
  };
}

it("shows private and project task activity on Home, with explicit lifecycle transitions and archived history", async () => {
  await using stack = new AsyncDisposableStack();
  const { router, updateSessions, updateJob, job } = await setup(stack, "home", true, false, {
    secondJob: true,
    privateJob: true,
  });
  let current = jobSession(job, {
    status: "running",
    latestProgress: { text: "Checking the inbox", at },
    pendingRequestCount: 2,
    activeWorkerCount: 1,
    totalWorkerCount: 3,
  });
  const project = jobSession(
    { ...job, id: secondJobId, threadId: secondJobThread.id, title: secondJobThread.title },
    {
      workspaceMode: "project",
      projectId: PROJECT_ID,
      projectName: "render",
      status: "completed",
      latestResult: { status: "completed", summary: "A finished project result", at },
    },
  );
  const update = (patch: Partial<BotJobSessionSummary>) => {
    current = { ...current, ...patch };
    updateSessions([current, project]);
    return current;
  };
  update({});
  const pause = vi.fn(() =>
    Effect.sync(() => update({ controlState: "paused", status: "paused", controlGeneration: 3 })),
  );
  const resume = vi.fn(() =>
    Effect.sync(() => update({ controlState: "open", status: "queued", controlGeneration: 4 })),
  );
  const cancel = vi.fn(() =>
    Effect.sync(() =>
      update({ controlState: "cancelled", status: "cancelled", controlGeneration: 5 }),
    ),
  );
  const reopen = vi.fn(() =>
    Effect.sync(() => {
      updateJob({ status: "active", archivedAt: null });
      return update({
        controlState: "open",
        status: "idle",
        controlGeneration: current.controlGeneration + 1,
        archivedAt: null,
      });
    }),
  );
  stack.use(answerRpc(methods.pauseJob, pause));
  stack.use(answerRpc(methods.resumeJob, resume));
  stack.use(answerRpc(methods.cancelJob, cancel));
  stack.use(answerRpc(methods.reopenJob, reopen));
  stack.use(
    answerRpc(methods.archiveChat, () =>
      Effect.sync(() => {
        update({ status: "archived", archivedAt: at, controlGeneration: 7 });
        return updateJob({ status: "archived", archivedAt: at });
      }),
    ),
  );
  await using _screen = await render(<AppRoot router={router} />, { router: false, locale: false });
  const task = page.getByRole("listitem", { name: job.title });
  const other = page.getByRole("listitem", { name: project.title });
  await expect.element(task.getByText("Bot workspace", { exact: true })).toBeVisible();
  await expect
    .element(
      page
        .getByRole("article")
        .filter({ hasText: "Job digest done" })
        .getByText("Bot workspace", { exact: true }),
    )
    .toBeVisible();
  expect(task.element().textContent).not.toContain(BOT_BACKING_PROJECT_PREFIX);
  await expect.element(task.getByText("Checking the inbox", { exact: true })).toBeVisible();
  await expect.element(task.getByText("Pending requests: 2")).toBeVisible();
  await expect.element(task.getByText("Workers: 1 active / 3 total")).toBeVisible();
  await expect.element(other.getByText("render", { exact: true })).toBeVisible();
  await expect.element(other.getByText("A finished project result", { exact: true })).toBeVisible();
  await task.getByRole("button", { name: "Pause", exact: true }).click();
  expect(pause).toHaveBeenCalledExactlyOnceWith({ botId, chatId: jobId, expectedGeneration: 2 });
  await task.getByRole("button", { name: "Open Job Chat" }).click();
  await expect.element(heading(job.title)).toBeVisible();
  await expect.element(includes("Bot workspace").first()).toBeVisible();
  await expect
    .element(includes("This Job is paused. Use Resume to give it a new instruction."))
    .toBeVisible();
  const composer = page.getByTestId("composer-editor");
  await userEvent.fill(composer, "Should not send");
  const form = page.elementLocator(composer.element().closest("form")!);
  await expect
    .element(
      form.getByRole("button", {
        name: "This Job is paused. Use Resume to give it a new instruction.",
      }),
    )
    .toBeDisabled();
  expect(
    dispatchedCommands().find((command) => command.type === "message.dispatch"),
  ).toBeUndefined();
  await jobAction("Resume");
  const dialog = page.getByRole("dialog", { name: "Resume Job" });
  await expect.element(dialog.getByRole("button", { name: "Resume Job" })).toBeDisabled();
  await dialog
    .getByRole("textbox", { name: "Resume instruction" })
    .fill("Continue from the latest report");
  await dialog.getByRole("button", { name: "Resume Job" }).click();
  expect(resume).toHaveBeenCalledExactlyOnceWith({
    botId,
    chatId: jobId,
    expectedGeneration: 3,
    text: "Continue from the latest report",
    idempotencyKey: expect.any(String),
  });
  await expect.element(dialog).not.toBeInTheDocument();
  await jobAction("Cancel Job");
  await expect
    .element(includes("This Job is cancelled. Reopen it to continue chatting."))
    .toBeVisible();
  expect(cancel).toHaveBeenCalledExactlyOnceWith({ botId, chatId: jobId, expectedGeneration: 4 });
  await jobAction("Reopen Job");
  await expect
    .element(includes("This Job is cancelled. Reopen it to continue chatting."))
    .not.toBeInTheDocument();
  await jobAction("Archive Job Chat");
  await expect.element(heading("Home Chat")).toBeVisible();
  await expect.element(task).not.toBeInTheDocument();
  await button("Archived").click();
  await task.getByRole("button", { name: "Reopen Job" }).click();
  await expect.element(task).not.toBeInTheDocument();
  expect(reopen.mock.calls).toEqual([
    [{ botId, chatId: jobId, expectedGeneration: 5 }],
    [{ botId, chatId: jobId, expectedGeneration: 7 }],
  ]);
});

it.each(["project", "bot_workspace"] as const)(
  "blocks sends on a direct %s Job thread without reading an unrelated Bot's detail",
  async (workspaceMode) => {
    await using stack = new AsyncDisposableStack();
    const { router, job, updateSessions, send, getDetail } = await setup(
      stack,
      "direct-job",
      false,
      false,
      { unrelatedBot: true, privateJob: workspaceMode === "bot_workspace" },
    );
    const paused = jobSession(job, {
      ...(workspaceMode === "project" ? { workspaceMode, projectId: PROJECT_ID } : {}),
      controlState: "paused",
      status: "paused",
    });
    updateSessions([paused]);
    await using _screen = await render(<AppRoot router={router} />, {
      router: false,
      locale: false,
    });
    const composer = page.getByTestId("composer-editor");
    await userEvent.fill(composer, "Do not submit this draft");
    const form = page.elementLocator(composer.element().closest("form")!);
    await expect
      .element(
        form.getByRole("button", {
          name: "This Job is paused. Use Resume to give it a new instruction.",
        }),
      )
      .toBeDisabled();
    if (workspaceMode === "bot_workspace") {
      expect(readThreadShell(jobRef)?.projectId).toBe(`${BOT_BACKING_PROJECT_PREFIX}${botId}`);
      expect(readProjects().map(({ id }) => id)).not.toContain(job.projectId);
      await button("Toggle thread details panel").click();
      await expect
        .element(page.getByRole("heading", { name: "Bot Private Directory" }))
        .toBeVisible();
      await expect
        .element(page.getByRole("heading", { name: "Project Workspace" }))
        .not.toBeInTheDocument();
      await expect
        .element(includes("This project workspace is unavailable."))
        .not.toBeInTheDocument();
    }
    await act(() =>
      updateSessions([{ ...paused, activeHostGrant: jobRequest({ state: "revoking" }) }]),
    );
    await expect
      .element(
        form.getByRole("button", {
          name: "This Job is blocked until Host access is revoked.",
        }),
      )
      .toBeDisabled();
    await composer.click();
    await userEvent.keyboard("{Enter}");
    expect(send).not.toHaveBeenCalled();
    expect(dispatchedCommands().some((command) => command.type === "message.dispatch")).toBe(false);
    expect(router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${jobThread.id}`);
    const requestedBotIds = getDetail.mock.calls.map(([input]) => input.botId);
    expect(new Set(requestedBotIds)).toEqual(new Set([botId]));
  },
);

it.each(["Bot detail", "Bot index"] as const)(
  "keeps a direct Job closed until retry recovers a failed %s lookup",
  async (failure) => {
    await using stack = new AsyncDisposableStack();
    const { router, job, updateJob, updateSessions, getDetail, holdDetail, setDetailAvailable } =
      await setup(stack, "direct-job", false, false, {
        detailFailure: failure === "Bot detail" ? "internal" : undefined,
        indexFailure: failure === "Bot index" ? "internal" : undefined,
        privateJob: true,
        unrelatedBot: true,
        jobHistory: true,
      });
    updateSessions([jobSession(job)]);
    await using _screen = await render(<AppRoot router={router} />, {
      router: false,
      locale: false,
    });
    const composer = page.getByTestId("composer-editor");
    const reply = includes(`Answer 0 for ${jobThread.id}.`);
    const verifyClosed = async () => {
      await expect.element(composer).not.toBeInTheDocument();
      await expect.element(reply).not.toBeInTheDocument();
      await expect.element(button("Toggle thread details panel")).not.toBeInTheDocument();
    };
    await expect
      .element(includes("Could not verify access to this Bot chat. Retry to check again."))
      .toBeVisible();
    await verifyClosed();
    await verifyDirectJobPaletteClosed(stack);
    const pending = Promise.withResolvers<void>();
    holdDetail(pending.promise);
    setDetailAvailable();
    getDetail.mockClear();
    const main = page.getByRole("main");
    await main.getByRole("button", { name: "Retry", exact: true }).click();
    await expect
      .element(main.getByRole("status"), { timeout: 3000 })
      .toHaveTextContent("Checking Job status…");
    await verifyClosed();
    await act(() => pending.resolve());
    await expect.element(reply).toBeVisible();
    await expect.element(composer).toBeVisible();
    openCommandPalette({ query: "Pin" });
    const palette = page.getByRole("dialog", { name: "Command palette" });
    await expect.element(palette.getByRole("option", { name: /^Pin thread\b/ })).toBeVisible();
    await userEvent.keyboard("{Escape}");
    await expect.element(palette).not.toBeInTheDocument();
    expect(new Set(getDetail.mock.calls.map(([input]) => input.botId))).toEqual(new Set([botId]));
    if (failure === "Bot detail") {
      await act(() => updateJob({ detachedAt: at }));
      await expect
        .element(includes("This Bot chat does not exist or you don’t have access."))
        .toBeVisible();
      await verifyClosed();
    }
  },
);

async function verifyDirectJobPaletteClosed(stack: AsyncDisposableStack) {
  const jobRef = scopeThreadRef(ENVIRONMENT_ID, jobThread.id);
  stack.defer(() => useComposerDraftStore.getState().clearDraftThread(jobRef));
  await act(() => useComposerDraftStore.getState().setPrompt(jobRef, "Private Job draft"));
  openCommandPalette({ query: "Pin" });
  const palette = page.getByRole("dialog", { name: "Command palette" });
  await expect.element(palette).toBeVisible();
  await expect
    .element(palette.getByRole("option", { name: /^(?:Pin|Settle) thread\b/ }))
    .not.toBeInTheDocument();
  await expect.element(palette.getByText(jobThread.title, { exact: true })).not.toBeInTheDocument();
  await userEvent.fill(palette.getByRole("combobox"), "Copy prompt link");
  await expect
    .element(palette.getByRole("option", { name: /^Copy prompt link\b/ }))
    .not.toBeInTheDocument();
  await userEvent.keyboard("{Escape}");
  await expect.element(palette).not.toBeInTheDocument();
}

it.each([
  { detailFailure: "forbidden" },
  { indexFailure: "not_found" },
  { detailFailure: "deleted" },
  {},
] as const)(
  "closes a direct Job without Retry for %j or an empty Job session list",
  async (options) => {
    await using stack = new AsyncDisposableStack();
    const { router, updateSessions } = await setup(stack, "direct-job", false, false, options);
    updateSessions([]);
    await using _screen = await render(<AppRoot router={router} />, {
      router: false,
      locale: false,
    });
    await expect
      .element(includes("This Bot chat does not exist or you don’t have access."))
      .toBeVisible();
    await expect
      .element(page.getByRole("main").getByRole("button", { name: "Retry", exact: true }))
      .not.toBeInTheDocument();
    await expect.element(page.getByTestId("composer-editor")).not.toBeInTheDocument();
    await verifyDirectJobPaletteClosed(stack);
  },
);

it("keeps a direct Job composer usable when the host omits Job sessions", async () => {
  await using stack = new AsyncDisposableStack();
  const { router } = await setup(stack, "direct-job");
  await using _screen = await render(<AppRoot router={router} />, { router: false, locale: false });
  const composer = page.getByTestId("composer-editor");
  await userEvent.fill(composer, "Continue this older Job");
  await expect
    .element(page.getByRole("button", { name: "Submit message", exact: true }))
    .toBeEnabled();
});

it("blocks Worker takeover and Assigned sends for a gateway outage, without blocking ordinary chats", async () => {
  await using stack = new AsyncDisposableStack();
  const { router, job, retryMcp, updateMcpStatus } = await setup(stack, "home", false, false, {
    worker: true,
  });
  updateMcpStatus([gatewayOutage]);
  await router.navigate({
    to: "/bots/$environmentId/$botId",
    params: { environmentId: ENVIRONMENT_ID, botId },
    search: { chat: job.id, worker: workerId },
  });
  await using _screen = await render(<AppRoot router={router} />, { router: false, locale: false });
  const gateway = page.getByRole("alert").filter({ hasText: gatewayMessage });
  const composer = page.getByTestId("composer-editor");
  const assertBlocked = async () => {
    await expect.element(gateway).toBeVisible();
    await expect.element(gateway.getByRole("button", { name: "Retry" })).not.toBeInTheDocument();
    await userEvent.fill(composer, "Do not submit during the outage");
    await expect.element(button(gatewayMessage)).toBeDisabled();
    await userEvent.keyboard("{Enter}");
    expect(dispatchedCommands().some((command) => command.type === "message.dispatch")).toBe(false);
  };
  await expect.element(button("Back to Lifecycle Bot / Inbox triage")).toBeVisible();
  await assertBlocked();
  await router.navigate({
    to: "/$environmentId/$threadId",
    params: { environmentId: ENVIRONMENT_ID, threadId: assignedThread.id },
  });
  await assertBlocked();
  await router.navigate({
    to: "/$environmentId/$threadId",
    params: { environmentId: ENVIRONMENT_ID, threadId: ordinary.id },
  });
  await expect.element(gateway).not.toBeInTheDocument();
  await userEvent.fill(composer, "Ordinary chats can still submit");
  await expect.element(button("Submit message")).toBeEnabled();
  expect(retryMcp).not.toHaveBeenCalled();
});

it("disables an open Resume dialog if the built-in gateway becomes unavailable", async () => {
  await using stack = new AsyncDisposableStack();
  const { router, job, updateSessions, updateMcpStatus } = await setup(stack, "job");
  updateSessions([jobSession(job, { controlState: "paused", status: "paused" })]);
  const resume = vi.fn(() => Effect.succeed(jobSession(job)));
  stack.use(answerRpc(methods.resumeJob, resume));
  await using _screen = await render(<AppRoot router={router} />, { router: false, locale: false });
  const control = button("Resume").first();
  await control.click();
  const dialog = page.getByRole("dialog", { name: "Resume Job" });
  await userEvent.fill(
    dialog.getByRole("textbox", { name: "Resume instruction" }),
    "Continue later",
  );
  const submit = dialog.getByRole("button", { name: "Resume Job" });
  await expect.element(submit).toBeEnabled();
  await act(() => updateMcpStatus([gatewayOutage]));
  await expect.element(dialog.getByRole("status")).toHaveTextContent(gatewayMessage);
  await expect.element(submit).toBeDisabled();
  submit.element().closest("form")!.requestSubmit();
  expect(resume).not.toHaveBeenCalled();
});

it("warns for optional MCP outages but blocks chat for the built-in gateway until a retry succeeds", async () => {
  await using stack = new AsyncDisposableStack();
  const { router, retryMcp, updateMcpStatus, updateSettingsWrite } = await setup(stack, "home");
  updateMcpStatus([
    {
      serverName: "external-search",
      status: "unavailable",
      reason: "http_error",
      httpStatus: 503,
      retryable: true,
      isBuiltinGateway: false,
      checkedAt: at,
    },
  ]);
  await using _screen = await render(<AppRoot router={router} />, { router: false, locale: false });
  const warning = page
    .getByRole("alert")
    .filter({ hasText: "MCP server external-search is unavailable." });
  await expect.element(warning.getByText("HTTP 503")).toBeVisible();
  await expect
    .element(warning.getByText("You can keep chatting without this server’s tools."))
    .toBeVisible();
  const composer = page.getByTestId("composer-editor");
  await userEvent.fill(composer, "This chat does not need external search");
  const form = page.elementLocator(composer.element().closest("form")!);
  await expect.element(form.getByRole("button", { name: "Submit message" })).toBeEnabled();
  await warning.getByRole("button", { name: "Retry" }).click();
  await expect.element(warning).not.toBeInTheDocument();
  expect(retryMcp).toHaveBeenNthCalledWith(1, { botId, serverName: "external-search" });

  await act(() =>
    updateMcpStatus([
      {
        serverName: "t3-code",
        status: "unavailable",
        reason: "protocol_error",
        retryable: true,
        isBuiltinGateway: true,
        checkedAt: at,
      },
    ]),
  );
  const gateway = page
    .getByRole("alert")
    .filter({ hasText: "The built-in Bot MCP gateway is unavailable." });
  await page.viewport(360, 840);
  await expect.element(gateway.getByText("Protocol error")).toBeVisible();
  await expect.element(gateway.getByRole("link", { name: "Open gateway settings" })).toBeVisible();
  const alert = gateway.element();
  expect(alert.scrollWidth).toBeLessThanOrEqual(alert.clientWidth);
  await page.viewport(1250, 960);
  await expect.element(gateway.getByText(/sign in/i)).not.toBeInTheDocument();
  await expect
    .element(form.getByRole("button", { name: "The built-in Bot MCP gateway is unavailable." }))
    .toBeDisabled();
  const retryGateway = gateway.getByRole("button", { name: "Retry" });
  await expect.element(retryGateway).toBeVisible();
  await act(() => updateSettingsWrite(false));
  await expect.element(retryGateway).not.toBeInTheDocument();
  await act(() => updateSettingsWrite(true));
  await retryGateway.click();
  await expect.element(gateway).not.toBeInTheDocument();
  await expect.element(form.getByRole("button", { name: "Submit message" })).toBeEnabled();
  expect(retryMcp.mock.calls).toEqual([
    [{ botId, serverName: "external-search" }],
    [{ botId, serverName: "t3-code" }],
  ]);
});

it("discards a Resume instruction from history when browser Back changes the selected chat", async () => {
  await using stack = new AsyncDisposableStack();
  const { router, job, updateSessions } = await setup(stack, "home");
  updateSessions([jobSession(job, { controlState: "paused", status: "paused" })]);
  const resume = vi.fn(() => Effect.succeed(jobSession(job)));
  stack.use(answerRpc(methods.resumeJob, resume));
  await using _screen = await render(<AppRoot router={router} />, { router: false, locale: false });
  await router.navigate({
    to: "/bots/$environmentId/$botId",
    params: { environmentId: ENVIRONMENT_ID, botId },
    search: { chat: job.id },
  });
  await button("Chat history").first().click();
  await jobAction("Resume", true);
  const dialog = page.getByRole("dialog", { name: "Resume Job" });
  const instruction = dialog.getByRole("textbox", { name: "Resume instruction" });
  await instruction.fill("A draft for the previous route");
  await expect.element(dialog.getByRole("button", { name: "Resume Job" })).toBeEnabled();
  router.history.back();
  await expect.element(dialog).not.toBeInTheDocument();
  expect(router.state.location.search).toEqual({});
  await jobAction("Resume", true);
  await expect.element(instruction).toHaveValue("");
  expect(resume).not.toHaveBeenCalled();
});

const jobRequest = (patch?: Partial<BotJobHostGrantSummary>): BotJobHostGrantSummary => ({
  requestId: "review-local-log",
  botId,
  chatId: jobId,
  state: "requested",
  reason: "Read the host-only log",
  intentSummary: "Read a log",
  taskPrompt: "Summarize the log without editing files.",
  expectedJobGeneration: 2,
  scopeEpoch: 7,
  requestedAt: at,
  expiresAt: "2099-07-10T00:00:00.000Z",
  teardownUnconfirmed: false,
  ...patch,
});
const confirmJobHost = () => button("Confirm & Run with Host Access");

it("keeps an explicit Host confirmation stable through refresh and sends its exact fences", async () => {
  await using stack = new AsyncDisposableStack();
  const { router, job, updateSessions, holdDetail } = await setup(stack, "home", false, false, {
    jobHostProvider: "supported",
  });
  const grant = jobRequest();
  const initial = jobSession(job, { activeHostGrant: grant });
  updateSessions([initial]);
  const confirm = vi.fn(() =>
    Effect.sync(() => {
      const granted = { ...grant, state: "granted" as const };
      updateSessions([{ ...initial, activeHostGrant: granted }]);
      return granted;
    }),
  );
  stack.use(answerRpc(methods.confirmJobHostAccess, confirm));
  await using _screen = await render(<AppRoot router={router} />, { router: false, locale: false });
  const card = page.getByRole("alert").filter({ hasText: "Task Host access request" });
  await expect.element(card.getByText("Summarize the log without editing files.")).toBeVisible();
  await expect.element(card.getByText("Read the host-only log")).toBeVisible();
  await expect.element(card.getByText("Lifecycle Bot")).toBeVisible();
  await expect.element(confirmJobHost()).toBeEnabled();
  const original = card.element();
  const refresh = Promise.withResolvers<void>();
  await act(() => {
    holdDetail(refresh.promise);
    updateSessions([initial]);
  });
  await expect.element(confirmJobHost()).toBeDisabled();
  expect(card.element()).toBe(original);
  const updatedAt = "2026-01-01T00:00:01.000Z";
  await act(() => {
    updateSessions([{ ...initial, updatedAt }]);
    holdDetail(undefined);
    refresh.resolve();
  });
  await expect.element(confirmJobHost()).toBeEnabled();
  expect(card.element()).toBe(original);
  const task = page.getByRole("listitem", { name: job.title });
  await task.getByRole("button", { name: "Open Job Chat" }).click();
  await expect.element(confirmJobHost()).toBeEnabled();
  await confirmJobHost().click();
  await expect.element(includes("Host (Single run)")).toBeVisible();
  expect(confirm).toHaveBeenCalledExactlyOnceWith({
    botId,
    chatId: jobId,
    requestId: grant.requestId,
    expectedScopeEpoch: 7,
    expectedJobGeneration: 2,
    expectedUpdatedAt: updatedAt,
  });
});

it("blocks Host confirmation and narrows the displayed permission when the live Bot ceiling drops", async () => {
  await using stack = new AsyncDisposableStack();
  const { router, job, updateSessions, updateBot } = await setup(stack, "job", false, false, {
    jobHostProvider: "supported",
  });
  const grant = jobRequest();
  updateSessions([jobSession(job, { activeHostGrant: grant })]);
  const confirm = vi.fn(() => Effect.succeed(grant));
  stack.use(answerRpc(methods.confirmJobHostAccess, confirm));
  await using _screen = await render(<AppRoot router={router} />, { router: false, locale: false });
  const session = async () =>
    page.elementLocator(
      (await page.getByText("Session permission", { exact: true }).first().findElement()).closest(
        "div",
      )!,
    );
  const sidebarSession = async () =>
    page.elementLocator(
      (
        await page
          .elementLocator(document.querySelector('[aria-label="Bot details"]')!)
          .getByText("Session permission", { exact: true })
          .findElement()
      ).closest("div")!,
    );
  await expect.element((await session()).getByText("Full access", { exact: true })).toBeVisible();
  await expect
    .element((await sidebarSession()).getByText("Full access", { exact: true }))
    .toBeVisible();
  await expect.element(confirmJobHost()).toBeEnabled();
  await act(() => updateBot({ permissionCeiling: "read-only" }));
  await expect
    .element(includes("This task needs Full access before it can run on the host."))
    .toBeVisible();
  await expect.element((await session()).getByText("Read-only", { exact: true })).toBeVisible();
  await expect
    .element((await sidebarSession()).getByText("Read-only", { exact: true }))
    .toBeVisible();
  await expect.element(confirmJobHost()).toBeDisabled();
  expect(confirm).not.toHaveBeenCalled();
});

it("gates Job Host confirmation on Plan, permission, exact intent and a live expiry; denial remains available", async () => {
  await using stack = new AsyncDisposableStack();
  const { router, job, updateSessions } = await setup(stack, "job", false, false, {
    jobHostProvider: "supported",
  });
  const grant = jobRequest();
  const initial = jobSession(job, { activeHostGrant: grant });
  updateSessions([
    { ...initial, permissions: { ...initial.permissions, interactionMode: "plan" } },
  ]);
  const deny = vi.fn(() =>
    Effect.sync(() => {
      updateSessions([jobSession(job)]);
      return { ...grant, state: "closed" as const };
    }),
  );
  stack.use(answerRpc(methods.denyJobHostAccess, deny));
  await using _screen = await render(<AppRoot router={router} />, { router: false, locale: false });
  await expect.element(includes("Bot ceiling")).toBeVisible();
  const session = includes("Session permission (Plan)");
  await expect.element(session).toBeVisible();
  await expect
    .element(
      page
        .elementLocator(session.element().closest("div")!)
        .getByText("Read-only", { exact: true }),
    )
    .toBeVisible();
  await expect.element(includes("Access scope")).toBeVisible();
  await expect.element(includes("Host access is not available in Plan mode.")).toBeVisible();
  await expect.element(confirmJobHost()).toBeDisabled();
  await act(() =>
    updateSessions([
      {
        ...initial,
        permissions: { ...initial.permissions, effectiveExecutionPermission: "read-only" },
      },
    ]),
  );
  await expect
    .element(includes("This task needs Full access before it can run on the host."))
    .toBeVisible();
  const { taskPrompt: _prompt, ...noPrompt } = grant;
  await act(() => updateSessions([{ ...initial, activeHostGrant: noPrompt }]));
  await expect.element(page.getByText(/The host did not provide the task prompt/)).toBeVisible();
  await act(() => updateSessions([initial]));
  await expect.element(confirmJobHost()).toBeEnabled();
  const expiry = Date.parse(grant.expiresAt);
  const expiryStore = deadlineStore(expiry);
  using clock = vi.spyOn(Date, "now");
  await act(() => {
    clock.mockReturnValueOnce(expiry);
    expiryStore.refresh();
  });
  await expect.element(includes("This request has expired.")).toBeVisible();
  await expect.element(confirmJobHost()).toBeDisabled();
  await button("Deny").click();
  await expect.element(confirmJobHost()).not.toBeInTheDocument();
  expect(deny).toHaveBeenCalledExactlyOnceWith({
    botId,
    chatId: jobId,
    requestId: grant.requestId,
    expectedJobGeneration: 2,
  });
});

it("uses the Job host clock for expiry when the client clock is skewed", async () => {
  await using stack = new AsyncDisposableStack();
  using _timers = fakeTimers();
  const now = Date.parse("2026-01-01T00:10:00.000Z");
  vi.setSystemTime(now);
  const { router, job, updateSessions } = await setup(stack, "job", false, false, {
    jobHostProvider: "supported",
  });
  const grant = jobRequest({
    requestedAt: new Date(now - 16 * 60_000).toISOString(),
    expiresAt: new Date(now - 60_000).toISOString(),
  });
  const initial = jobSession(job, { activeHostGrant: grant });
  updateSessions([initial]);
  const confirm = vi.fn(() => Effect.succeed(grant));
  stack.use(answerRpc(methods.confirmJobHostAccess, confirm));
  await using _screen = await render(<AppRoot router={router} />, { router: false, locale: false });
  const clock = (serverTimeMs: number | undefined) =>
    recordServerClock(ENVIRONMENT_ID, {
      serverTimeMs,
      requestedAtMs: now,
      receivedAtMs: now,
    });
  try {
    await act(() => {
      clock(now - 5 * 60_000);
      updateSessions([{ ...initial, updatedAt: new Date(now).toISOString() }]);
    });
    await expect.element(confirmJobHost()).toBeEnabled();
    await expect.element(includes("This request has expired.")).not.toBeInTheDocument();
    await act(() => {
      clock(now + 5 * 60_000);
      updateSessions([{ ...initial, updatedAt: new Date(now + 1).toISOString() }]);
    });
    await expect.element(confirmJobHost()).toBeDisabled();
    await expect.element(includes("This request has expired.")).toBeVisible();
    await expect.element(button("Deny")).toBeEnabled();
    expect(confirm).not.toHaveBeenCalled();
  } finally {
    clock(undefined);
  }
});

it("revokes without a working provider probe and retries an unconfirmed teardown without sending", async () => {
  await using stack = new AsyncDisposableStack();
  const { router, job, updateSessions } = await setup(stack, "job", false, false, {
    jobHostProvider: "offline",
  });
  const grant = jobRequest();
  const initial = jobSession(job, { activeHostGrant: grant });
  updateSessions([initial]);
  const revoke = vi
    .fn((): Effect.Effect<BotJobHostGrantSummary | null, Y3BotsError> => Effect.succeed(null))
    .mockImplementationOnce(() =>
      Effect.suspend(() => {
        // No index event: the guarded command has to refresh the read after the rejection.
        updateSessions(
          [
            {
              ...initial,
              status: "blocked",
              drainPending: true,
              activeHostGrant: { ...grant, state: "revoking", teardownUnconfirmed: true },
            },
          ],
          false,
        );
        return Effect.fail(
          new Y3BotsError({
            code: "unavailable",
            reason: "host_access_teardown_unconfirmed",
            detail: "private teardown path",
          }),
        );
      }),
    )
    .mockImplementationOnce(() =>
      Effect.sync(() => {
        updateSessions([jobSession(job)]);
        return null;
      }),
    );
  stack.use(answerRpc(methods.revokeJobHostAccess, revoke));
  await using _screen = await render(<AppRoot router={router} />, { router: false, locale: false });
  await expect
    .element(includes("The saved task model must support Codey strict ACP v4 Host access."))
    .toBeVisible();
  await expect.element(confirmJobHost()).toBeDisabled();
  await act(() =>
    updateSessions([{ ...initial, activeHostGrant: { ...grant, state: "granted" } }]),
  );
  await button("Revoke").click();
  await expect.element(button("Retry revoke")).toBeEnabled();
  expect(page.getByText(/private teardown path/).query()).toBeNull();
  await expect.element(includes("This Job is blocked until Host access is revoked.")).toBeVisible();
  const editor = page.getByTestId("composer-editor");
  await userEvent.fill(editor, "This must remain a draft");
  await expect
    .element(
      page
        .elementLocator(editor.element().closest("form")!)
        .getByRole("button", { name: "This Job is blocked until Host access is revoked." }),
    )
    .toBeDisabled();
  await button("Retry revoke").click();
  await expect.element(button("Retry revoke")).not.toBeInTheDocument();
  const revokeInput = { botId, chatId: jobId, requestId: grant.requestId };
  expect(revoke).toHaveBeenCalledTimes(2);
  expect(revoke).toHaveBeenNthCalledWith(1, revokeInput);
  expect(revoke).toHaveBeenNthCalledWith(2, revokeInput);
  expect(
    dispatchedCommands().find((command) => command.type === "message.dispatch"),
  ).toBeUndefined();
});

it("keeps task Host controls and permission labels within a narrow German Home", async () => {
  await using stack = new AsyncDisposableStack();
  const { router, job, updateSessions } = await setup(stack, "home", false, false, {
    jobHostProvider: "supported",
    privateJob: true,
  });
  await page.viewport(360, 780);
  updateSessions([jobSession(job, { activeHostGrant: jobRequest() })]);
  await using _screen = await render(<AppRoot router={router} />, { router: false, locale: "de" });
  const scope = includes("Zugriffsbereich");
  const action = button("Bestätigen und auf Host ausführen");
  await expect.element(scope).toBeVisible();
  await expect.element(action).toBeEnabled();
  const permissions = scope.element().closest("dl")!;
  expect(permissions.scrollWidth).toBeLessThanOrEqual(permissions.clientWidth);
  const task = page.getByRole("listitem", { name: job.title });
  const row = task.element();
  const rowBounds = row.getBoundingClientRect();
  const actionBounds = action.element().getBoundingClientRect();
  expect(actionBounds.left).toBeGreaterThanOrEqual(rowBounds.left);
  expect(actionBounds.right).toBeLessThanOrEqual(rowBounds.right);
  expect(row.scrollWidth).toBeLessThanOrEqual(row.clientWidth);
});

it("keeps the Home composer and timeline reachable with tasks expanded and an alert on a short viewport", async () => {
  await using stack = new AsyncDisposableStack();
  const { router, job, updateSessions, updateBot } = await setup(stack, "home", true);
  await page.viewport(360, 420);
  updateBot({ status: "paused" });
  updateSessions([jobSession(job, { activeHostGrant: jobRequest() })]);
  await using _screen = await render(<AppRoot router={router} />, { router: false, locale: false });
  await expect.element(includes("Bot paused").first()).toBeInTheDocument();
  const task = page.getByRole("listitem", { name: job.title });
  await expect.element(task).toBeVisible();
  expect(task.element().closest("details")?.open).toBe(true);
  const report = includes("Job digest done");
  await expect.element(report).toBeVisible();
  const expand = button("Expand composer");
  await expect.element(expand).toBeVisible();
  function expectReachable(element: Element) {
    const bounds = element.getBoundingClientRect();
    expect(bounds.top).toBeGreaterThan(report.element().getBoundingClientRect().top);
    expect(bounds.bottom).toBeLessThanOrEqual(window.innerHeight);
    expect(element.contains(document.elementFromPoint(bounds.left + 5, bounds.top + 5))).toBe(true);
  }
  expectReachable(expand.element());
  await expand.click();
  const composer = page.getByTestId("composer-editor");
  await expect.element(composer).toBeVisible();
  expectReachable(composer.element());
});

it("uses the singular Spanish Job status in a blocked Home report", async () => {
  await using stack = new AsyncDisposableStack();
  const { router } = await setup(stack, "home", true);
  // AppRoot owns the router.
  await using screen = await render(<AppRoot router={router} />, { router: false, locale: "es" });
  const report = screen.getByRole("article").filter({ hasText: "Job access revoked" });
  await expect.element(report.getByText("Bloqueado", { exact: true })).toBeVisible();
});

it("renders passive Home reports in timeline order and opens their Job Chat without sending a prompt", async () => {
  await using stack = new AsyncDisposableStack();
  const { router, send, updateJob, deleteJob } = await setup(stack, "home", true);
  // AppRoot owns the router and locale.
  await using screen = await render(<AppRoot router={router} />, { router: false, locale: false });
  const articles = screen
    .getByRole("article")
    .filter({ has: page.getByRole("heading", { name: jobThread.title }) });
  await expect.element(articles.nth(3)).toBeVisible();
  expect(articles.all().map((card) => card.element().textContent)).toEqual([
    expect.stringMatching(/Blocked.*render.*Job access revoked.*Open Job Chat/s),
    expect.stringMatching(/Failed.*render.*Job digest failed.*Open Job Chat/s),
    expect.stringMatching(/Needs you.*render.*Job needs your approval.*Open Job Chat/s),
    expect.stringMatching(/Completed.*render.*Job digest done.*Open Job Chat/s),
  ]);
  await articles.nth(2).getByRole("button", { name: "Open Job Chat" }).click();
  await expect.element(heading(jobThread.title)).toBeVisible();
  expect(router.state.location.search).toEqual({ chat: jobId });
  expect(includes("Job needs your approval").query()).toBeNull();
  await page.getByRole("link", { name: "Tasks", exact: true }).click();
  await expect
    .element(page.getByRole("button", { name: /Inbox triage Coordinator/ }))
    .toBeVisible();
  await router.navigate({
    to: "/bots/$environmentId/$botId",
    params: { environmentId: ENVIRONMENT_ID, botId },
    search: {},
  });
  updateJob({ status: "archived", archivedAt: at });
  await expect.element(articles.nth(1).getByText("Archived", { exact: true })).toBeVisible();
  await expect
    .element(articles.nth(1).getByRole("button", { name: "Open Job Chat" }))
    .toBeVisible();
  deleteJob();
  await expect.element(articles.nth(1).getByText("Job Chat deleted")).toBeVisible();
  expect(articles.nth(1).getByRole("button", { name: "Open Job Chat" }).query()).toBeNull();
  expect(send).not.toHaveBeenCalled();
  expect(dispatchedCommands()).not.toEqual(
    expect.arrayContaining([expect.objectContaining({ type: "message.dispatch" })]),
  );
});

it("renames across header, history and Tasks and archives/restores without discarding the worktree", async () => {
  await using stack = new AsyncDisposableStack();
  const { router, rename, remove, updateJob } = await setup(stack, "job");
  const renameFailure = new Y3BotsError({ code: "internal", detail: "/private/rename" });
  rename.mockImplementationOnce(() => Effect.fail(renameFailure));
  let archiveAttempts = 0;
  let restoreAttempts = 0;
  stack.use(
    answerRpc(methods.archiveChat, () =>
      ++archiveAttempts === 1
        ? Effect.fail(new Y3BotsError({ code: "internal", detail: "/private/archive" }))
        : Effect.sync(() => updateJob({ status: "archived", archivedAt: at })),
    ),
  );
  stack.use(
    answerRpc(methods.restoreChat, () =>
      ++restoreAttempts === 1
        ? Effect.fail(new Y3BotsError({ code: "internal", detail: "/private/restore" }))
        : Effect.sync(() => updateJob({ status: "active", archivedAt: null })),
    ),
  );
  useComposerDraftStore.getState().setPrompt(jobRef, "Keep this draft when archived");
  stack.defer(() => useComposerDraftStore.getState().clearDraftThread(jobRef));
  // AppRoot owns the router and locale.
  await using screen = await render(<AppRoot router={router} />, { router: false, locale: false });
  await jobAction("Rename Job Chat");
  const dialog = page.getByRole("dialog", { name: "Rename Job Chat" });
  const title = dialog.getByRole("textbox", { name: "Chat title", exact: true });
  await title.fill("   ");
  await expect.element(dialog.getByRole("button", { name: "Save" })).toBeDisabled();
  await title.fill("  Triage revised  ");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect.element(dialog.getByText("Could not rename Job Chat. Try again.")).toBeVisible();
  await expect.element(title).toHaveValue("  Triage revised  ");
  expect(includes("/private/rename").query()).toBeNull();
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect.element(heading("Triage revised")).toBeVisible();
  expect(rename).toHaveBeenCalledTimes(2);
  expect(rename).toHaveBeenLastCalledWith(
    expect.objectContaining({
      title: "Triage revised",
      botId,
      chatId: jobId,
      clientRequestId: expect.any(String),
    }),
  );
  await screen.getByRole("link", { name: "Tasks", exact: true }).click();
  await expect
    .element(page.getByRole("button", { name: /Triage revised Coordinator/ }))
    .toBeVisible();
  await page.getByRole("link", { name: "Chat", exact: true }).click();
  await button("Chat history").first().click();
  await expect.element(history.getByText("Triage revised")).toBeVisible();
  await jobAction("Archive Job Chat", true);
  await expect.element(history.getByText("Could not archive Job Chat. Try again.")).toBeVisible();
  await jobAction("Archive Job Chat", true);
  await expect.element(history.getByRole("heading", { name: "Archived chats" })).toBeVisible();
  expect(useComposerDraftStore.getState().getComposerDraft(jobRef)?.prompt).toBe(
    "Keep this draft when archived",
  );
  await history.getByRole("button", { name: "Close" }).click();
  await expect.element(heading("Home Chat")).toBeVisible();
  await page.getByRole("link", { name: "Automations", exact: true }).click();
  await expect.element(page.getByText(/The destination Job Chat is archived/)).toBeVisible();
  await expect.element(page.getByRole("switch", { name: "Enable Daily triage" })).toBeDisabled();
  await page.getByRole("link", { name: "Chat", exact: true }).click();
  await button("Chat history").first().click();
  await jobAction("Restore", true);
  await expect.element(history.getByText("Could not restore Job Chat. Try again.")).toBeVisible();
  await jobAction("Restore", true);
  await expect
    .element(history.getByRole("heading", { name: "Archived chats" }))
    .not.toBeInTheDocument();
  expect(
    readThreadShell({ environmentId: ENVIRONMENT_ID, threadId: jobThread.id })?.worktreePath,
  ).toBe(worktreePath);
  expect(remove).not.toHaveBeenCalled();
});

it("requires fresh confirmation after changed impact and keeps the report open on returning Home", async () => {
  await using stack = new AsyncDisposableStack();
  const { router, remove, preview, readReport } = await setup(stack, "job");
  // AppRoot owns the router and locale.
  await using screen = await render(<AppRoot router={router} />, { router: false, locale: false });
  await jobAction("Permanently delete Job Chat");
  const dialog = page.getByRole("dialog", { name: "Permanently delete Job Chat" });
  const confirm = dialog.getByRole("button", { name: "Permanently delete", exact: true });
  const consent = dialog.getByRole("checkbox", { name: /I reviewed the impact/ });
  await expect.element(confirm).toBeDisabled();
  expect(
    dialog
      .getByRole("definition")
      .all()
      .map((entry) => entry.element().textContent),
  ).toEqual(["1", "3", "2", "1", "2"]);
  await expect.element(dialog.getByText("Clean worktree · eligible for cleanup")).toBeVisible();
  await expect.element(dialog.getByText("This worktree has uncommitted changes.")).toBeVisible();
  expect(remove).not.toHaveBeenCalled();
  await consent.click();
  await confirm.click();
  await expect
    .element(
      dialog.getByText("The impact changed. Review the updated preview and confirm again.", {
        exact: true,
      }),
    )
    .toBeVisible();
  await expect.element(dialog.getByRole("definition").first()).toBeVisible();
  expect(dialog.getByRole("definition").first().element().textContent).toBe("2");
  await expect.element(confirm).toBeDisabled();
  await expect.element(consent).not.toBeChecked();
  expect(preview).toHaveBeenCalledTimes(2);
  expect(remove).toHaveBeenCalledTimes(1);
  await consent.click();
  await confirm.click();
  const report = page.getByRole("dialog", { name: "Job Chat deletion report" });
  await expect.element(report.getByText(worktreePath, { exact: true })).toBeVisible();
  await expect.element(report.getByText("This worktree is shared.")).toBeVisible();
  expect(remove.mock.calls[0]![0].clientRequestId).not.toBe(
    remove.mock.calls[1]![0].clientRequestId,
  );
  await report.getByRole("button", { name: "Re-check report" }).click();
  await expect
    .element(report.getByText("/workspace/render/.worktrees/rechecked", { exact: true }))
    .toBeVisible();
  expect(readReport).toHaveBeenCalledExactlyOnceWith({
    botId,
    chatId: jobId,
    deletionId: "report-1",
  });
  await report.getByRole("button", { name: "Close", exact: true }).last().click();
  expect(router.state.location.search).toEqual({});
  await expect
    .element(screen.getByRole("heading", { name: "Home Chat", exact: true, level: 1 }))
    .toBeVisible();
  await screen.getByRole("link", { name: "Automations", exact: true }).click();
  await expect.element(screen.getByText(/The destination Job Chat was deleted/)).toBeVisible();
  await expect.element(page.getByRole("switch", { name: "Enable Daily triage" })).toBeDisabled();
});

it("protects Home Chat and keeps ordinary assigned threads on the Unassign path", async () => {
  await using stack = new AsyncDisposableStack();
  const { router, preview, remove } = await setup(stack, "home", false, false, { hostScope: true });
  // AppRoot owns the router and locale.
  await using screen = await render(<AppRoot router={router} />, { router: false, locale: false });
  await expect.element(heading("Home Chat")).toBeVisible();
  expect(button("Job Chat actions").query()).toBeNull();
  await button("Chat history").first().click();
  await expect.element(history.getByText("Home Chat", { exact: true })).toBeVisible();
  expect(history.getByRole("button", { name: "Job Chat actions" }).all()).toHaveLength(1);
  expect(history.getByText(assignedThread.title).query()).toBeNull();
  await history.getByRole("button", { name: "Close" }).click();
  await expect
    .element(screen.getByRole("link", { name: assignedThread.title, exact: true }).last())
    .toBeVisible();
  await expect.element(button("Unassign (take over myself)").last()).toBeVisible();
  expect(button("Job Chat actions").query()).toBeNull();
  expect(preview).not.toHaveBeenCalled();
  expect(remove).not.toHaveBeenCalled();
  await router.navigate({
    to: "/$environmentId/$threadId",
    params: { environmentId: ENVIRONMENT_ID, threadId: assignedThread.id },
  });
  await expect.element(page.getByText("Workspace", { exact: true }).last()).toBeVisible();
  expect(page.getByText(/Host Full Access/).query()).toBeNull();
  const unassign = page.getByRole("menuitem", { name: "Unassign (take over myself)" });
  const deleteItem = page.getByRole("menuitem", { name: /^Delete(?:…)?$/ });
  await button(`Thread actions for ${assignedThread.title}`).click();
  await expect.element(unassign).toBeVisible();
  expect(deleteItem.query()).toBeNull();
  await page
    .getByRole("menu")
    .first()
    .element()
    .dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  const row = page
    .getByTestId("sidebar-row-card")
    .filter({ hasText: assignedThread.title })
    .first();
  await row.click({ button: "right" });
  await expect.element(unassign).toBeVisible();
  expect(deleteItem.query()).toBeNull();
});

it("disables generic Delete before the Bot index arrives, then exposes Unassign in the open menu", async () => {
  await using stack = new AsyncDisposableStack();
  const { router, sendIndex, indexReady } = await setup(stack, "cold-assigned");
  await using _screen = await render(<AppRoot router={router} />, { router: false, locale: false });
  const actions = button(`Thread actions for ${assignedThread.title}`);
  const menu = page.getByRole("menu");
  const genericDelete = menu.getByRole("menuitem", { name: /^Delete/ });
  const unassign = menu.getByRole("menuitem", { name: "Unassign (take over myself)" });
  await indexReady;
  await actions.click();
  await expect.element(genericDelete).toBeDisabled();
  await expect.element(genericDelete.getByText("Checking Bot assignment…")).toBeVisible();
  expect(unassign.query()).toBeNull();
  sendIndex();
  await expect.element(unassign).toBeVisible();
  expect(genericDelete.query()).toBeNull();
});

it("enables ordinary Delete across the header, palette, sidebar and batch while the Bot index is live", async () => {
  await using stack = new AsyncDisposableStack();
  const { router, indexReady, sendIndex, failIndex, retryReady } = await setup(
    stack,
    "cold-ordinary",
  );
  const selection = useThreadSelectionStore.getState();
  stack.defer(selection.clearSelection);
  // The app provides a real router and locale.
  await using screen = await render(<AppRoot router={router} />, { router: false, locale: false });
  const actions = button(`Thread actions for ${ordinary.title}`);
  const menu = page.getByRole("menu");
  const remove = menu.getByRole("menuitem", { name: /^Delete/ });
  const sidebarRow = screen.getByTestId("sidebar-row-card").filter({ hasText: ordinary.title });
  await indexReady;
  await actions.click();
  await expect.element(remove).toBeDisabled();
  await expect.element(remove.getByText("Checking Bot assignment…")).toBeVisible();
  await userEvent.keyboard("{Escape}");

  openCommandPalette({ query: "Delete" });
  const palette = page.getByRole("dialog", { name: "Command palette" });
  const paletteDelete = palette.getByRole("option", {
    name: /^Delete(?:\s*Checking Bot assignment…)?$/,
  });
  await expect.element(paletteDelete).toHaveAttribute("aria-disabled", "true");
  await expect.element(paletteDelete.getByText("Checking Bot assignment…")).toBeVisible();
  sendIndex();
  await expect.element(paletteDelete).not.toHaveAttribute("aria-disabled", "true");
  const index = appAtomRegistry.get(y3Bots.index(ENVIRONMENT_ID));
  expect(AsyncResult.isSuccess(index) && index.waiting).toBe(true);
  await userEvent.keyboard("{Escape}");

  await actions.click();
  await expect.element(remove).toBeEnabled();
  await userEvent.keyboard("{Escape}");
  await sidebarRow.click({ button: "right" });
  await expect.element(remove).toBeEnabled();
  failIndex();
  await expect.element(remove).toBeDisabled();
  await expect
    .element(remove.getByText("Could not check Bot assignment. Retry the check."))
    .toBeVisible();
  await menu.getByRole("menuitem", { name: "Retry Bot assignment check" }).click();
  await retryReady;
  sendIndex();
  const ordinaryKey = scopedThreadKey(scopeThreadRef(ENVIRONMENT_ID, ordinary.id));
  const key = scopedThreadKey(scopeThreadRef(ENVIRONMENT_ID, secondOrdinary.id));
  selection.toggleThread(key, ordinaryKey);
  await sidebarRow.click({ button: "right" });
  const batchDelete = menu.getByRole("menuitem", { name: "Delete (2)" });
  await expect.element(batchDelete).toBeEnabled();
  await batchDelete.click();
  const confirm = page.getByRole("alertdialog", { name: "Delete 2 threads?" });
  await expect.element(confirm).toBeVisible();
  const nextAssignment = {
    ...scopeThreadRef(ENVIRONMENT_ID, secondOrdinary.id),
    authorityEpoch: 1,
    botId,
    botName: "Lifecycle Bot",
    chatId: BotChatId.make("assigned-during-confirmation"),
  };
  sendIndex(nextAssignment);
  await expect.poll(() => readGenericThreadDeleteBlock(nextAssignment)).toBe("assigned");
  await confirm.getByRole("button", { name: "Confirm", exact: true }).click();
  await expect.element(page.getByText("Failed to delete threads", { exact: true })).toBeVisible();
  expect(dispatchedCommands().filter(({ type }) => type === "thread.delete")).toEqual([]);
  await sidebarRow.click({ button: "right" });
  await expect.element(remove).toBeDisabled();
  await expect.element(remove.getByText(/Unassign this thread before/)).toBeVisible();
});

it.each(["header", "sidebar", "batch", "archived"] as const)(
  "dispatches ordinary thread deletion after a live index and confirmation from %s",
  async (entry) => {
    await using stack = new AsyncDisposableStack();
    const isArchived = entry === "archived";
    const target = isArchived ? archived : ordinary;
    const { router, indexReady, sendIndex } = await setup(
      stack,
      isArchived ? "cold-archive" : "cold-ordinary",
    );
    const selection = useThreadSelectionStore.getState();
    stack.defer(selection.clearSelection);
    // AppRoot owns the router and locale.
    await using screen = await render(<AppRoot router={router} />, {
      router: false,
      locale: false,
    });
    await indexReady;
    if (entry === "header") {
      await button(`Thread actions for ${target.title}`).click();
    } else if (isArchived) {
      refreshArchivedThreadsForEnvironment(ENVIRONMENT_ID);
      await expect.element(button(`Delete ${target.title}`)).toBeDisabled();
      await page.getByText(target.title, { exact: true }).click({ button: "right" });
    } else {
      if (entry === "batch") {
        selection.toggleThread(
          scopedThreadKey(scopeThreadRef(ENVIRONMENT_ID, secondOrdinary.id)),
          scopedThreadKey(scopeThreadRef(ENVIRONMENT_ID, target.id)),
        );
      }
      await screen
        .getByTestId("sidebar-row-card")
        .filter({ hasText: target.title })
        .click({ button: "right" });
    }
    const remove = page.getByRole("menuitem", { name: /^Delete/ });
    await expect.element(remove).toBeDisabled();
    sendIndex();
    await expect.element(remove).toBeEnabled();
    const index = appAtomRegistry.get(y3Bots.index(ENVIRONMENT_ID));
    expect(AsyncResult.isSuccess(index) && index.waiting).toBe(true);
    await remove.click();
    const confirm = page.getByRole("alertdialog", {
      name: entry === "batch" ? "Delete 2 threads?" : `Delete thread "${target.title}"?`,
    });
    await expect.element(confirm).toBeVisible();
    await expect.element(remove).not.toBeInTheDocument();
    await confirm.getByRole("button", { name: "Confirm", exact: true }).click();
    const deleted = entry === "batch" ? [target.id, secondOrdinary.id] : [target.id];
    await expect
      .poll(() =>
        dispatchedCommands()
          .flatMap((command) => (command.type === "thread.delete" ? [command.threadId] : []))
          .sort(),
      )
      .toEqual(deleted.sort());
    if (!isArchived)
      await expect
        .poll(() => router.state.location.pathname)
        .not.toBe(`/${ENVIRONMENT_ID}/${target.id}`);
  },
);

it("isolates a syncing peer host and checks both hosts for a mixed selection", async () => {
  await using stack = new AsyncDisposableStack();
  const { router, indexReady, sendIndex } = await setup(stack, "cold-ordinary");
  const peerId = EnvironmentId.make("lifecycle-peer");
  const peer = {
    ...threadWithHistory("lifecycle-peer-finished", 1),
    title: "Finished peer thread",
  };
  const peerIndex = Promise.withResolvers<Queue.Enqueue<BotIndexEvent>>();
  stack.use(
    installFakePeerEnvironment({
      environmentId: peerId,
      label: "Peer host",
      threads: [peer],
      index: Stream.callback<BotIndexEvent>((queue) => Effect.sync(() => peerIndex.resolve(queue))),
    }),
  );
  const selection = useThreadSelectionStore.getState();
  stack.defer(selection.clearSelection);
  // The app provides a real router and locale.
  await using screen = await render(<AppRoot router={router} />, { router: false, locale: false });
  await indexReady;
  sendIndex();
  const host = {
    environmentId: peerId,
    label: "Peer host",
    connectionId: "lifecycle-peer-route",
    httpBaseUrl: location.origin,
    wsBaseUrl: location.origin.replace(/^http/, "ws"),
  };
  const registration = new BearerConnectionRegistration({
    target: new BearerConnectionTarget(host),
    profile: new BearerConnectionProfile(host),
    credential: new BearerConnectionCredential({ token: "fake-peer-session" }),
  });
  stack.defer(async () => {
    await runAtomCommand(appAtomRegistry, environmentCatalog.remove, peerId);
  });
  expect(
    (await runAtomCommand(appAtomRegistry, environmentCatalog.register, registration))._tag,
  ).toBe("Success");
  const menu = page.getByRole("menu");
  const remove = menu.getByRole("menuitem", { name: /^Delete/ });
  const row = (name: string) => screen.getByTestId("sidebar-row-card").filter({ hasText: name });
  await expect.element(row(peer.title)).toBeVisible();
  const peerEvents = await peerIndex.promise;
  expect(readGenericThreadDeleteBlock(scopeThreadRef(peerId, peer.id))).toBe("syncing");
  await row(ordinary.title).click({ button: "right" });
  await expect.element(remove).toBeEnabled();
  await userEvent.keyboard("{Escape}");
  await expect.element(menu).not.toBeInTheDocument();
  selection.toggleThread(
    scopedThreadKey(scopeThreadRef(peerId, peer.id)),
    scopedThreadKey(scopeThreadRef(ENVIRONMENT_ID, ordinary.id)),
  );
  await row(ordinary.title).click({ button: "right" });
  await expect.element(remove).toBeDisabled();
  await expect.element(remove.getByText("Checking Bot assignment…")).toBeVisible();
  Queue.offerUnsafe(peerEvents, { type: "snapshot", revision: 0, bots: [] });
  await expect.element(menu.getByRole("menuitem", { name: "Delete (2)" })).toBeEnabled();
  await userEvent.keyboard("{Escape}");

  // A selected remote thread may no longer have a visible shell when its host goes away.
  selection.clearSelection();
  selection.toggleThread(
    scopedThreadKey(scopeThreadRef(EnvironmentId.make("disconnected-peer"), peer.id)),
    scopedThreadKey(scopeThreadRef(ENVIRONMENT_ID, ordinary.id)),
  );
  await row(ordinary.title).click({ button: "right" });
  await expect.element(menu.getByRole("menuitem", { name: /^Delete \(2\)/ })).toBeDisabled();
  await expect.element(remove.getByText("Checking Bot assignment…")).toBeVisible();
  await userEvent.keyboard("{Escape}");
});

it("uses current Bot authority and archived shell evidence for archived context and inline Delete", async () => {
  await using stack = new AsyncDisposableStack();
  const { router, indexReady, sendIndex } = await setup(stack, "cold-archive");
  // The app provides a real router and locale.
  await using _screen = await render(<AppRoot router={router} />, { router: false, locale: false });
  const inline = button(`Delete ${archived.title}`);
  const remove = page.getByRole("menuitem", { name: /^Delete/ });
  await indexReady;
  refreshArchivedThreadsForEnvironment(ENVIRONMENT_ID);
  await expect.element(inline).toBeDisabled();
  await page.getByText(archived.title, { exact: true }).click({ button: "right" });
  await expect.element(remove).toBeDisabled();
  await expect.element(remove.getByText("Checking Bot assignment…")).toBeVisible();
  sendIndex();
  await expect.element(remove).toBeEnabled();
  await expect.element(inline).toBeEnabled();
  await userEvent.keyboard("{Escape}");
  await expect.element(button(`Delete ${archivedJob.title}`)).not.toBeInTheDocument();
  await expect.element(button(`Delete ${archivedAssigned.title}`)).toBeDisabled();
  await page.getByText(archivedJob.title, { exact: true }).click({ button: "right" });
  await expect
    .element(page.getByRole("menuitem", { name: "Manage Bot Chats from the Bot workspace." }))
    .toBeDisabled();
  expect(remove.query()).toBeNull();
});

it.each(["job", "assigned"] as const)(
  "switches only the locked model of a %s chat, using the same model-only dialog",
  async (kind) => {
    await using stack = new AsyncDisposableStack();
    const { router, migrate, setMigrationBlock, publishMigratedShell } = await setup(
      stack,
      "job",
      false,
      true,
    );
    // The app provides a real router and locale.
    await using _screen = await render(<AppRoot router={router} />, {
      router: false,
      locale: false,
    });
    if (kind === "assigned")
      await router.navigate({ to: "/$environmentId/$threadId", params: assignedRef });
    const menu = page.getByRole("menu");
    const lockedBefore = page.getByRole("button", { name: /GPT-5\.4/ });
    const lockedAfter = page.getByRole("button", { name: /GPT-5\.5/ });
    const switchModel = menu.getByRole("menuitem", { name: "Switch model", exact: true });
    const sync = menu.getByRole("menuitem", { name: "Sync to Bot default model", exact: true });
    const otherMenu = button(
      kind === "job" ? "Job Chat actions" : `Thread actions for ${assignedThread.title}`,
    );
    await expect.element(lockedBefore).toBeEnabled();
    await otherMenu.click();
    await expect.element(switchModel).toBeEnabled();
    await expect.element(sync).toBeEnabled(); // The saved model only differs in its options.
    await userEvent.keyboard("{Escape}");

    setMigrationBlock("turn_active");
    await lockedBefore.click();
    await sync.click();
    await expect
      .element(page.getByRole("alert").filter({ hasText: "This chat is busy." }))
      .toBeVisible();
    expect(page.getByText("Private server details").query()).toBeNull();
    await expect.element(lockedBefore).toBeEnabled();
    expect(migrate.mock.lastCall?.[0]).toEqual({
      botId,
      chatId: kind === "job" ? jobId : assignedId,
      expectedAuthorityEpoch: kind === "job" ? 0 : 1,
      expectedUpdatedAt: at,
      useBotDefault: true,
    });

    setMigrationBlock("runtime_request_pending");
    await lockedBefore.click();
    await sync.click();
    await expect
      .element(page.getByRole("alert").filter({ hasText: "Respond to the pending approval" }))
      .toBeVisible();

    setMigrationBlock(null);
    await (kind === "job" ? lockedBefore : otherMenu).click();
    await switchModel.click();
    const dialog = page.getByRole("dialog", { name: "Switch model" });
    await expect.element(dialog).toBeVisible();
    expect(dialog.getByText("Permission ceiling", { exact: true }).query()).toBeNull();
    await dialog.getByRole("combobox", { name: "Model", exact: true }).click();
    await page.getByRole("option", { name: "GPT-5.5", exact: true }).click();
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await expect.element(dialog).not.toBeInTheDocument();
    await expect
      .element(page.getByText("Syncing chat model…", { exact: true }).first())
      .toBeVisible();
    expect(lockedAfter.query()).toBeNull();
    expect(migrate.mock.lastCall?.[0]).toEqual({
      botId,
      chatId: kind === "job" ? jobId : assignedId,
      expectedAuthorityEpoch: kind === "job" ? 0 : 1,
      expectedUpdatedAt: at,
      modelSelection: {
        providerInstanceId: homeThread.modelSelection!.instanceId,
        model: "gpt-5.5",
      },
    });
    const editor = page.getByTestId("composer-editor");
    await userEvent.fill(editor, "Wait for the active model");
    await expect.element(button("Syncing chat model…")).toBeDisabled();
    await userEvent.keyboard("{Enter}");
    expect(dispatchedCommands().filter(({ type }) => type === "message.dispatch")).toEqual([]);
    expect(editor.element().textContent).toBe("Wait for the active model");
    publishMigratedShell();
    await expect.element(lockedAfter).toBeEnabled();
    await expect.element(button("Syncing chat model…")).not.toBeInTheDocument();
    if (kind === "assigned") {
      expect(router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${assignedThread.id}`);
      await expect.element(button("Unassign (take over myself)")).toBeVisible();
    } else {
      expect(readThreadShell(jobRef)?.worktreePath).toBe(worktreePath);
    }

    await lockedAfter.click();
    await sync.click();
    await expect
      .element(page.getByText("Syncing chat model…", { exact: true }).first())
      .toBeVisible();
    expect(migrate.mock.lastCall?.[0]).toEqual({
      botId,
      chatId: kind === "job" ? jobId : assignedId,
      expectedAuthorityEpoch: kind === "job" ? 0 : 1,
      expectedUpdatedAt: "2026-01-01T00:00:01.000Z",
      useBotDefault: true,
    });
    publishMigratedShell();
    await expect.element(lockedBefore).toBeEnabled();
    await lockedBefore.click();
    await expect.element(switchModel).toBeEnabled();
    await expect.element(sync).not.toBeInTheDocument();
  },
);

it("refreshes a cold assigned sidebar model menu and rejects its captured target after a revision or transfer", async () => {
  await using stack = new AsyncDisposableStack();
  const detail = Promise.withResolvers<void>();
  const { router, indexReady, sendIndex, replaceAssignment, migrate } = await setup(
    stack,
    "cold-ordinary",
    false,
    true,
    { detailReady: detail.promise },
  );
  // AppRoot owns the router and locale.
  await using screen = await render(<AppRoot router={router} />, { router: false, locale: false });
  await indexReady;
  sendIndex();
  await screen
    .getByTestId("sidebar-row-card")
    .filter({ hasText: assignedThread.title })
    .click({ button: "right" });
  const switchModel = page.getByRole("menuitem", { name: "Switch model", exact: true });
  await expect.element(switchModel).toBeDisabled();
  detail.resolve();
  await expect.element(switchModel).toBeEnabled();

  const oldVersion = createAssignedModelMenu(assignedRef);
  using _old = oldVersion.mount();
  expect(oldVersion.read()?.enabled).toBe(true);
  const updatedAt = "2026-01-01T00:00:02.000Z";
  replaceAssignment({ updatedAt });
  await expect.element(switchModel).toBeDisabled();
  const oldOwner = createAssignedModelMenu(assignedRef);
  using _owner = oldOwner.mount();
  await expect.poll(() => oldOwner.read()).toMatchObject({ enabled: true, chat: { updatedAt } });
  await oldVersion.run("bot-sync-model", mSource);

  const nextId = BotChatId.make("new-owner-chat");
  replaceAssignment({ id: nextId, authorityEpoch: 2 });
  await expect.poll(() => readBotThreadAuthority(assignedRef)?.authorityEpoch).toBe(2);
  const reopened = createAssignedModelMenu(assignedRef);
  using _new = reopened.mount();
  await expect.poll(() => reopened.read()).toMatchObject({ enabled: true, chat: { id: nextId } });
  await oldOwner.run("bot-sync-model", mSource);
  expect(migrate).not.toHaveBeenCalled();
  await reopened.run("bot-sync-model", mSource);
  expect(migrate).toHaveBeenCalledExactlyOnceWith({
    botId,
    chatId: nextId,
    expectedAuthorityEpoch: 2,
    expectedUpdatedAt: updatedAt,
    useBotDefault: true,
  });
});

it("does not close a different Job's model editor when an earlier migration resolves", async () => {
  await using stack = new AsyncDisposableStack();
  const { router } = await setup(stack, "job", false, false, { secondJob: true });
  const started = Promise.withResolvers<void>();
  const reply = Promise.withResolvers<void>();
  const completed = Promise.withResolvers<void>();
  const migrate = y3Bots.migrateChatRuntime.run;
  using _migrate = vi
    .spyOn(y3Bots.migrateChatRuntime, "run")
    .mockImplementation((registry, target) =>
      migrate(registry, target).pipe(Effect.tap(() => Effect.sync(() => completed.resolve()))),
    );
  stack.use(
    answerRpc(methods.migrateChatRuntime, () =>
      Effect.gen(function* () {
        const result = appAtomRegistry.get(
          y3Bots.get({ environmentId: ENVIRONMENT_ID, input: { botId } }),
        );
        const job = AsyncResult.getOrElse(result, () => null)?.chats.find(({ id }) => id === jobId);
        if (!job) throw new Error("Missing first Job");
        started.resolve();
        yield* Effect.promise(() => reply.promise);
        return job;
      }),
    ),
  );
  // AppRoot owns the router and locale.
  await using _screen = await render(<AppRoot router={router} />, { router: false, locale: false });
  const openEditor = () => jobAction("Switch model");
  const dialog = page.getByRole("dialog", { name: "Switch model", exact: true });
  await openEditor();
  await dialog.getByRole("combobox", { name: "Model", exact: true }).click();
  await page.getByRole("option", { name: "GPT-5.5", exact: true }).click();
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await started.promise;
  await router.navigate({
    to: "/bots/$environmentId/$botId",
    params: { environmentId: ENVIRONMENT_ID, botId },
    search: { chat: secondJobId },
  });
  await expect.element(heading(secondJobThread.title)).toBeVisible();
  await openEditor();
  const currentDescription = dialog.getByText(
    new RegExp(`Change the model for ${secondJobThread.title}`),
  );
  await expect.element(currentDescription).toBeVisible();
  await act(async () => {
    reply.resolve();
    await completed.promise;
  });
  expect(currentDescription.query()).not.toBeNull();
});

const deletionDialog = page.getByRole("dialog", { name: "Permanently delete Job Chat" });
const deletionConsent = deletionDialog.getByRole("checkbox", { name: /I reviewed the impact/ });
const deletionReport = page.getByRole("dialog", { name: "Job Chat deletion report" });
const retargetGuidance =
  "Choose Home Chat or an active Job Chat. To use a new Job Chat, create it from the Chat tab, then return to select it.";

async function confirmJobDeletion() {
  await jobAction("Permanently delete Job Chat");
  await deletionConsent.click();
  await deletionDialog.getByRole("button", { name: "Permanently delete", exact: true }).click();
}

it("keeps the Bot mounted across thread removal before the delete response, then clears the draft and preview", async () => {
  await using stack = new AsyncDisposableStack();
  const { router, report, deleteJob } = await setup(stack, "job");
  const started = Promise.withResolvers<void>();
  const reply = Promise.withResolvers<BotChatDeletionReport>();
  stack.use(
    answerRpc(methods.deleteChat, () =>
      Effect.promise(() => {
        started.resolve();
        return reply.promise;
      }),
    ),
  );
  const pixel = Uint8Array.from(
    atob(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jN1sAAAAASUVORK5CYII=",
    ),
    (char) => char.charCodeAt(0),
  );
  const file = new File([pixel], "draft.png", { type: "image/png" });
  const previewUrl = URL.createObjectURL(file);
  const revoke = vi.spyOn(URL, "revokeObjectURL");
  stack.defer(() => {
    revoke.mockRestore();
    URL.revokeObjectURL(previewUrl);
    useComposerDraftStore.getState().clearDraftThread(jobRef);
  });
  useComposerDraftStore.getState().setPrompt(jobRef, "Delete this draft");
  useComposerDraftStore.getState().addImages(jobRef, [
    {
      type: "image",
      id: "job-draft-file",
      name: file.name,
      mimeType: file.type,
      sizeBytes: file.size,
      file,
      previewUrl,
    },
  ]);
  await using _screen = await render(<AppRoot router={router} />, { router: false, locale: false });
  await expect.element(heading(jobThread.title)).toBeVisible();
  const composer = page.getByTestId("composer-editor");
  await expect.element(composer).toBeInTheDocument();
  await confirmJobDeletion();
  await started.promise;
  deleteFakeThread(jobThread);
  await expect.element(composer).not.toBeInTheDocument();
  expect(readThreadShell(jobRef)).toBeNull();
  expect(router.state.location.pathname).toBe(route);
  expect(router.state.location.search).toEqual({ chat: jobId });
  await expect.element(deletionDialog).toBeVisible();
  expect(useComposerDraftStore.getState().getComposerDraft(jobRef)?.images).toHaveLength(1);
  deleteJob();
  reply.resolve(report);
  await expect.element(deletionReport.getByText(worktreePath, { exact: true })).toBeVisible();
  expect(useComposerDraftStore.getState().getComposerDraft(jobRef)).toBeNull();
  expect(revoke).toHaveBeenCalledWith(previewUrl);
  await deletionReport.getByRole("button", { name: "Close", exact: true }).last().click();
  await expect.element(heading("Home Chat")).toBeVisible();
});

it.each(["delete", "archive"] as const)(
  "a pending %s cannot hijack navigation to Automations",
  async (kind) => {
    await using stack = new AsyncDisposableStack();
    const { router, report, deleteJob, updateJob } = await setup(stack, "job");
    const started = Promise.withResolvers<void>();
    const finish = Promise.withResolvers<void>();
    stack.use(
      answerRpc(kind === "delete" ? methods.deleteChat : methods.archiveChat, () =>
        Effect.promise(async () => {
          started.resolve();
          await finish.promise;
          if (kind === "archive") return updateJob({ status: "archived", archivedAt: at });
          deleteJob();
          return report;
        }),
      ),
    );
    await using screen = await render(<AppRoot router={router} />, {
      router: false,
      locale: false,
    });
    if (kind === "delete") await confirmJobDeletion();
    else await jobAction("Archive Job Chat");
    await started.promise;
    await router.navigate({
      to: "/bots/$environmentId/$botId",
      params: { environmentId: ENVIRONMENT_ID, botId },
      search: { tab: "automations", chat: jobId },
    });
    await expect.element(heading("Automations")).toBeVisible();
    finish.resolve();
    await expect
      .element(
        screen.getByText(
          `The destination Job Chat ${kind === "archive" ? "is archived" : "was deleted"}`,
          { exact: false },
        ),
      )
      .toBeVisible();
    expect(router.state.location.search).toEqual({ tab: "automations", chat: jobId });
    expect(deletionReport.query()).toBeNull();
  },
);

it("forgets a delete confirmation when navigating between chats", async () => {
  await using stack = new AsyncDisposableStack();
  const { router } = await setup(stack, "job");
  await using _screen = await render(<AppRoot router={router} />, { router: false, locale: false });
  await jobAction("Permanently delete Job Chat");
  await deletionConsent.click();
  await router.navigate({
    to: "/bots/$environmentId/$botId",
    params: { environmentId: ENVIRONMENT_ID, botId },
    search: {},
  });
  await expect.element(deletionDialog).not.toBeInTheDocument();
  await router.history.back();
  await expect.element(heading(jobThread.title)).toBeVisible();
  await jobAction("Permanently delete Job Chat");
  await expect.element(deletionConsent).not.toBeChecked();
});

it("sanitizes unknown report details and discards a cached receipt on permission downgrade", async () => {
  await using stack = new AsyncDisposableStack();
  const { router, report, updateSettingsWrite, preview } = await setup(stack, "job");
  const secret = "/private/job-deletion-diagnostics";
  let failPreview = true;
  stack.use(
    answerRpc(methods.previewDeleteChat, () =>
      failPreview ? Effect.fail(new Y3BotsError({ code: "internal", detail: secret })) : preview(),
    ),
  );
  stack.use(
    answerRpc(methods.deleteChat, () =>
      Effect.succeed({
        ...report,
        status: "failed",
        lastError: secret,
        preservedWorktrees: [
          {
            path: worktreePath,
            branch: "private-branch",
            prUrl: "https://example.test/private-pr",
            reasons: [secret],
          },
        ],
      }),
    ),
  );
  stack.use(
    answerRpc(methods.getChatDeletionReport, () =>
      Effect.fail(new Y3BotsError({ code: "internal", detail: secret })),
    ),
  );
  await using _screen = await render(<AppRoot router={router} />, { router: false, locale: false });
  await jobAction("Permanently delete Job Chat");
  await expect
    .element(deletionDialog.getByText("Could not check the deletion impact."))
    .toBeVisible();
  expect(includes(secret).query()).toBeNull();
  failPreview = false;
  await deletionDialog.getByRole("button", { name: "Retry" }).click();
  await deletionConsent.click();
  await deletionDialog.getByRole("button", { name: "Permanently delete", exact: true }).click();
  await expect.element(deletionReport.getByText("Cleanup could not be confirmed.")).toBeVisible();
  await deletionReport.getByRole("button", { name: "Re-check report" }).click();
  await expect
    .element(deletionReport.getByText("Could not load the deletion report."))
    .toBeVisible();
  expect(includes(secret).query()).toBeNull();
  await expect.element(deletionReport.getByText("private-branch")).toBeVisible();
  updateSettingsWrite(false);
  await expect
    .element(deletionDialog.getByText("This connection cannot delete Job Chats."))
    .toBeVisible();
  for (const value of [worktreePath, "private-branch", "https://example.test/private-pr"])
    expect(includes(value).query()).toBeNull();
  updateSettingsWrite(true);
  await expect.element(deletionConsent).toBeVisible();
  expect(deletionReport.query()).toBeNull();
});

it("keeps an open Automation editor and its unsaved input after the selected Job Chat is removed", async () => {
  await using stack = new AsyncDisposableStack();
  const { router, deleteJob } = await setup(stack, "job");
  await using screen = await render(<AppRoot router={router} />, { router: false, locale: false });
  await screen.getByRole("link", { name: "Automations", exact: true }).click();
  await button("Schedule actions").click();
  await page.getByRole("menuitem", { name: "Edit schedule" }).click();
  const editor = page.getByRole("dialog", { name: "Edit schedule" });
  const name = editor.getByRole("textbox", { name: "Schedule name" });
  await name.fill("Unsaved changes");
  deleteFakeThread(jobThread);
  deleteJob();
  await expect.element(editor.getByText(retargetGuidance)).toBeVisible();
  await expect.element(name).toHaveValue("Unsaved changes");
  await expect.element(editor.getByRole("button", { name: "Save schedule" })).toBeDisabled();
  await editor.getByRole("button", { name: "Close", exact: true }).first().click();
  await expect.element(heading("Automations")).toBeVisible();
  await screen.getByRole("link", { name: "Tasks", exact: true }).click();
  await expect.element(heading("Tasks")).toBeVisible();
  expect(router.state.location.search).toEqual({ tab: "tasks" });
});

it("keeps Tasks usable when a remote deletion removes its selected chat", async () => {
  await using stack = new AsyncDisposableStack();
  const { router, deleteJob } = await setup(stack, "job");
  await using screen = await render(<AppRoot router={router} />, { router: false, locale: false });
  await screen.getByRole("link", { name: "Tasks", exact: true }).click();
  await expect
    .element(page.getByRole("button", { name: /Inbox triage Coordinator/ }))
    .toBeVisible();
  deleteFakeThread(jobThread);
  deleteJob();
  const chatTab = screen.getByRole("link", { name: "Chat", exact: true });
  await expect.element(chatTab).toHaveAttribute("href", route);
  await expect.element(heading("Tasks")).toBeVisible();
  await expect
    .element(page.getByRole("button", { name: /Inbox triage Coordinator/ }))
    .toBeVisible();
  expect(router.state.location.search).toEqual({ tab: "tasks", chat: jobId });
});
