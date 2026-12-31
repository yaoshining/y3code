// oxlint-disable-next-line effecttsgo/node-builtin-import -- a loopback Images API fixture needs a real HTTP listener.
import * as NodeHttp from "node:http";
// oxlint-disable-next-line effecttsgo/node-builtin-import, t3code/namespace-node-imports -- Spy on Node's mutable descriptor API.
import NodeFSP from "node:fs/promises";
import { BotMcpStdioTransport } from "../mcp/BotMcpStdioTransport.ts";
import { expect, it } from "@effect/vitest";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { detachedAcpGroupExited } from "../process/agentScope.ts";
import * as McpSchema from "effect/ai/McpSchema";
import * as McpServer from "effect/ai/McpServer";
import * as Tool from "effect/ai/Tool";
import * as Toolkit from "effect/ai/Toolkit";
import * as McpHttpServer from "../mcp/McpHttpServer.ts";
import * as McpInvocationContext from "../mcp/McpInvocationContext.ts";
import * as ToolFailures from "../mcp/ToolFailures.ts";
import * as Schema from "effect/Schema";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Context from "effect/Context";
import * as AssetAccess from "../assets/AssetAccess.ts";
import * as AssetSigner from "../assets/AssetSigner.ts";
import * as NativeAppIconResolver from "../assets/NativeAppIconResolver.ts";
import * as WorkspacePreviewRevisions from "../assets/WorkspacePreviewRevisions.ts";
import * as ProjectFaviconResolver from "../project/ProjectFaviconResolver.ts";
import * as BuiltInDrivers from "../sourceControl/builtInDrivers.ts";
import { renderLocalAvatar } from "./BotAvatarRaster.ts";
import { type AvatarHarness, VerifiedAvatarHarnesses } from "./BotAvatarGeneration.ts";
import {
  AuthSessionId,
  EnvironmentId,
  CommandId,
  EventId,
  NodeId,
  RunId,
  MessageId,
  ProjectId,
  ProviderTurnId,
  ProviderSessionId,
  RuntimeRequestId,
  ScheduledTaskId,
  TurnItemId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import {
  AuthSettingsWriteScope,
  AuthOrchestrationReadScope,
  AuthOrchestrationOperateScope,
  AuthTerminalReadScope,
} from "@t3tools/contracts/auth";
import { ChatAttachmentId } from "@t3tools/contracts/chatAttachment";
import {
  BotAcceptanceDeliveryId,
  BotThreadReferenceId,
  BotClientRequestId,
  BotAutomationId,
  isBotBackingProjectId,
  type BotIndexEvent,
  BotDetail,
  BotHomeJobReport,
  BotChatId,
  BotRolePresetId,
  BotAvatarCandidateId,
  BotCreateProposalId,
  BotAvatarProposal,
  BotMemoryRevisionId,
  BotOccurrenceId,
  BotRunId,
  BotWorkerId,
  Y3_BOTS_WS_METHODS as rpc,
  Y3BotsRpcGroup,
  type Y3BotsError,
  BotMemoryTopicSlug,
  type BotMemoryPath,
  type BotCreateInput,
  type BotRecord,
  type BotUpsertAutomationInput,
} from "@t3tools/contracts/y3Bots";
import {
  ORCHESTRATION_V2_WS_METHODS,
  type OrchestrationV2ShellStreamItem,
  type OrchestrationV2DomainEvent,
  type OrchestrationV2ProviderThread,
} from "@t3tools/contracts/orchestrationV2";
import { WsOrchestrationV2SubscribeShellRpc, WS_METHODS } from "@t3tools/contracts/rpc";
import { BotAvatarProposalId, BotId } from "@t3tools/contracts/botIds";
import { DEFAULT_TERMINAL_ID } from "@t3tools/contracts/terminal";
import { McpServerName } from "@t3tools/contracts/agentTools";
import type { OrchestrationMessageContext } from "@t3tools/contracts/composerContext";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import * as NodeSocket from "@effect/platform-node/NodeSocket";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as IdAllocator from "@t3tools/provider-core/server/IdAllocator";
import * as McpProviderSessions from "@t3tools/provider-core/server/McpProviderSessions";
import * as ProviderContinuationRequests from "@t3tools/provider-core/server/ProviderContinuationRequests";
import { makeLazyProviderAdapter } from "@t3tools/provider-core/server/lazyAdapter";
import { CodeyBotProcessJournal } from "@t3tools/provider-pi/server/driver";
import * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import * as FeatureFlags from "@t3tools/shared/FeatureFlags";
import {
  formatComposerContextReference,
  threadContextRecord,
} from "@t3tools/shared/composerContextReferences";
import { modelSelectionsEqual } from "@t3tools/shared/model";
import * as Deferred from "effect/Deferred";
import * as Digest from "effect/crypto/Digest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as PubSub from "effect/PubSub";
import * as FileSystem from "effect/FileSystem";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as HttpServer from "effect/http/HttpServer";
import * as Path from "effect/Path";
import * as Option from "effect/Option";
import * as RpcClient from "effect/rpc/RpcClient";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as RpcMessage from "effect/rpc/RpcMessage";
import * as RpcSerialization from "effect/rpc/RpcSerialization";
import * as RpcServer from "effect/rpc/RpcServer";
import * as RpcTest from "effect/rpc/RpcTest";
import * as SqlClient from "effect/sql/SqlClient";
import * as Statement from "effect/sql/Statement";
import * as TestClock from "effect/testing/TestClock";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Stream from "effect/Stream";
import * as Tracer from "effect/Tracer";
import * as Ref from "effect/Ref";
import * as McpToolkitSupport from "../../testkit/McpToolkitSupport.ts";
import * as CapturingCodex from "../../testkit/CapturingCodexAdapter.ts";
import * as ProviderReplayHarness from "../../testkit/ProviderReplayHarness.ts";
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as CheckpointStore from "../checkpointing/CheckpointStore.ts";
import * as ServerConfig from "../config.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as GitWorkflow from "../git/GitWorkflowService.ts";
import * as McpGateway from "../mcp/McpGateway.ts";
import * as McpGatewayHttp from "../mcp/McpGatewayHttp.ts";
import * as McpClientOAuth from "../mcp/McpClientOAuth.ts";
import * as McpSessionRegistry from "../mcp/McpSessionRegistry.ts";
import * as McpSignInNotices from "../mcp/McpSignInNotices.ts";
import * as McpToolAccess from "../mcp/McpToolAccess.ts";
import { agentTools } from "../mcp/resolveAgentTools.ts";
import * as McpSessionRegistryTestkit from "../mcp/McpSessionRegistry.testkit.ts";
import { descriptorOf } from "../peer/PeerLinks.testkit.ts";
import { botOccurrenceId } from "@t3tools/y3-bots/admission";
import { makeClaudeQueryOptions } from "../orchestration-v2/Adapters/ClaudeAdapter.ts";
import { CodexProviderCapabilities } from "../orchestration-v2/Adapters/CodexAdapterSupport.ts";
import * as CommandOutputHub from "../orchestration-v2/CommandOutputHub.ts";
import * as ContextHandoffService from "../orchestration-v2/ContextHandoffService.ts";
import * as CommandReceiptStore from "../orchestration-v2/CommandReceiptStore.ts";
import * as EffectOutbox from "../orchestration-v2/EffectOutbox.ts";
import * as EventSink from "../orchestration-v2/EventSink.ts";
import * as EffectWorker from "../orchestration-v2/EffectWorker.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as ProviderAdapterRegistry from "../orchestration-v2/ProviderAdapterRegistry.ts";
import * as ProviderRuntimeRecoveryService from "../orchestration-v2/ProviderRuntimeRecoveryService.ts";
import * as ProviderSessionManager from "../orchestration-v2/ProviderSessionManager.ts";
import * as RuntimeRequestService from "../orchestration-v2/RuntimeRequestService.ts";
import * as RuntimeLayer from "../orchestration-v2/runtimeLayer.ts";
import * as RuntimePolicy from "../orchestration-v2/RuntimePolicy.ts";
import * as ThreadCommandExecutor from "../orchestration-v2/ThreadCommandExecutor.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as ThreadMessageIntake from "../orchestration-v2/ThreadMessageIntake.ts";
import * as DocumentText from "../provider/DocumentText.ts";
import { createPendingAttachmentId } from "../attachmentStore.ts";
import * as ThreadLaunchService from "../orchestration-v2/ThreadLaunchService.ts";
import * as Sqlite from "../persistence/Sqlite.ts";
import {
  layerTerminalWsRpc,
  OrchestrationDispatchWsRpcGroup,
  subscribeOrchestrationV2Shell,
  TerminalWsRpcGroup,
} from "../ws.ts";
import * as RpcAuthorization from "../auth/RpcAuthorization.ts";
import * as RpcInstrumentation from "../observability/RpcInstrumentation.ts";
import * as ManagedPolicy from "../policy/ManagedPolicy.ts";
import * as ProcessRunner from "../processRunner.ts";
import * as ManagedProjectFolders from "../project/ManagedProjectFolders.ts";
import * as ProjectCloneTracker from "../project/ProjectCloneTracker.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ProjectEnrichment from "../project/ProjectEnrichmentService.ts";
import * as ProjectSetupScriptRunner from "../project/ProjectSetupScriptRunner.ts";
import * as WorktreeSetupTracker from "../project/WorktreeSetupTracker.ts";
import * as ProviderInstallationGate from "../provider/ProviderInstallationGate.ts";
import * as ProviderInstanceRegistry from "../provider/ProviderInstanceRegistry.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ScheduledTaskService from "../scheduledTasks/ScheduledTaskService.ts";
import * as SecretRequests from "../secrets/SecretRequests.ts";
import * as SecretResolver from "@t3tools/secret-provider-core/server/SecretResolver";
import * as Scheduler from "../scheduling/Scheduler.ts";
import { ServerActivation } from "../serverActivation.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as AgentSourceControlEnvironment from "../sourceControl/AgentSourceControlEnvironment.ts";
import * as SourceControlProviderRegistry from "../sourceControl/SourceControlProviderRegistry.ts";
import * as SourceControlRepositoryService from "../sourceControl/SourceControlRepositoryService.ts";
import * as TestSourceControlHost from "@t3tools/source-control-testing/TestSourceControlHost";
import * as TerminalManager from "../terminal/Manager.ts";
import * as TextGeneration from "../textGeneration/TextGeneration.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import * as VcsDriverRegistry from "../vcs/VcsDriverRegistry.ts";
import * as VcsProcess from "../vcs/VcsProcess.ts";
import * as LayoutCommandApprovals from "../workspace/LayoutCommandApprovals.ts";
import * as TaskFolders from "../workspace/TaskFolders.ts";
import * as TaskFolderStore from "../workspace/TaskFolderStore.ts";
import * as WorkspaceFolders from "../workspace/WorkspaceFolders.ts";
import * as WorkspacePaths from "../workspace/WorkspacePaths.ts";
import { layerThreadWorktreeRestore } from "../workspace/restoreMissingWorktree.ts";
import * as BotBridge from "./BotExecutionBridge.ts";
import { directoryIdentity } from "./BotDeletionPaths.ts";
import * as BotDeletionReclaimer from "./BotDeletionReclaimer.ts";
import * as BotMemory from "./BotMemory.ts";
import * as BotStore from "./BotStore.ts";
import * as BotProposalStore from "./BotProposalStore.ts";
import { vi } from "vite-plus/test";
import * as BotRpc from "./BotRpc.ts";
import * as BotService from "./BotService.ts";
import { makeRunStore } from "./BotRunStore.ts";
import { makeWorkerStore } from "./BotWorkerStore.ts";
import { coordinatorToolNames } from "./BotPermissions.ts";
import * as BotJobStore from "./BotJobStore.ts";
import migration1 from "./migrations/001_Initial.ts";
import migration2 from "./migrations/002_Execution.ts";
import migration3 from "./migrations/003_NativeMessageAuthorization.ts";
import migration4 from "./migrations/004_WorkerToolAuthority.ts";
import migration5 from "./migrations/005_RolesAndAvatars.ts";
import migration6 from "./migrations/006_DeletedBotTombstones.ts";
import migration7 from "./migrations/007_DeletedThreadWriteGuards.ts";
import migration8 from "./migrations/008_SkillAuthorizations.ts";
import migration9 from "./migrations/009_WorkerFollowupRuns.ts";

const node = Layer.mergeAll(NodeServices.layer, NodeCrypto.layer);
const avatarSession = AuthSessionId.make("avatar-session");
const decodeAvatarProposal = Schema.decodeUnknownEffect(BotAvatarProposal);
const assetDependencies = Layer.mergeAll(
  WorkspacePreviewRevisions.layer,
  Layer.succeed(NativeAppIconResolver.NativeAppIconResolver, {
    resolve: () => Effect.succeed(null),
  }),
  Layer.succeed(ProjectFaviconResolver.ProjectFaviconResolver, {
    resolvePath: () => Effect.succeed(null),
    invalidate: () => Effect.void,
  }),
  Layer.succeed(BuiltInDrivers.SourceControlDrivers, BuiltInDrivers.fromInstances([])),
);
const models = [
  { providerInstanceId: ProviderInstanceId.make("codex"), model: "test-codex" },
  { providerInstanceId: ProviderInstanceId.make("claudeAgent"), model: "test-claude" },
  { providerInstanceId: ProviderInstanceId.make("opencode"), model: "test-opencode" },
] as const;
const getProviders = Effect.succeed(
  models.map(({ providerInstanceId, model }, index) => ({
    instanceId: providerInstanceId,
    driver: ProviderDriverKind.make(
      index === 0 ? "codex" : index === 1 ? "claudeAgent" : "opencode",
    ),
    enabled: true,
    installed: true,
    status: "ready",
    version: null,
    checkedAt: "2026-01-01T00:00:00.000Z",
    skills: [],
    slashCommands: [],
    auth: { status: "authenticated" },
    models: [{ slug: model, name: model, isCustom: false, capabilities: null }],
  })) satisfies readonly ServerProvider[],
);
const verifiedBotCapabilities = Effect.succeed({
  readOnlySandbox: "supported",
  mcpIsolation: "gateway_only",
  skillsIsolation: "allowlist_only",
} as const);
const adapters = models.map(({ providerInstanceId }, index) => ({
  instanceId: providerInstanceId,
  driver: ProviderDriverKind.make(index === 0 ? "codex" : index === 1 ? "claudeAgent" : "opencode"),
  getCapabilities: () => Effect.succeed(CodexProviderCapabilities),
  planSelectionTransition: () => Effect.succeed({ type: "apply_on_next_turn" }),
  botCapabilities:
    index < 2
      ? verifiedBotCapabilities
      : Effect.succeed({
          readOnlySandbox: "unavailable",
          mcpIsolation: "unsupported",
          skillsIsolation: "unsupported",
        }),
  openSession: ({ providerSessionId }) =>
    Effect.fail(
      new ProviderAdapter.ProviderAdapterOpenSessionError({
        driver: ProviderDriverKind.make(
          index === 0 ? "codex" : index === 1 ? "claudeAgent" : "opencode",
        ),
        providerSessionId,
        cause: "This test did not provide a provider session",
      }),
    ),
})) satisfies readonly ProviderAdapter.ProviderAdapter["Service"][];

const noMetadata = Effect.succeed({
  repositoryIdentity: null,
  faviconPath: null,
  repositoryIdentityResolved: false,
});
const enrichment = Layer.effect(
  ProjectEnrichment.ProjectEnrichmentService,
  Effect.gen(function* () {
    const changes = yield* PubSub.unbounded<never>();
    return {
      peek: () => noMetadata,
      request: () => Effect.void,
      readRepositoryIdentity: () => Effect.succeed(null),
      getAvailable: () => noMetadata,
      invalidate: () => Effect.void,
      refreshRepositoryIdentity: () => Effect.void,
      subscribeChanges: PubSub.subscribe(changes),
    };
  }),
);

const makeConfig = Effect.gen(function* () {
  const config = yield* ProviderReplayHarness.makeReplayServerConfig("y3-bots");
  const path = yield* Path.Path;
  return { ...config, botsEnabled: true, dbPath: path.join(config.stateDir, "statev2.sqlite") };
});

const harness = (
  config: ServerConfig.ServerConfig["Service"],
  options?: {
    readonly dispatchCrash?: "before" | "after";
    readonly rejectBotDispatch?: () => boolean;
    readonly beforeHomeModelDispatch?: (command: {
      readonly commandId: CommandId;
      readonly threadId: ThreadId;
    }) => Effect.Effect<
      void,
      Orchestrator.OrchestratorDispatchError | Orchestrator.OrchestratorProviderSelectionBusyError
    >;
    readonly liveMcpRegistry?: boolean;
    readonly onMcpThreadRevoked?: (threadId: ThreadId) => Effect.Effect<void>;
    readonly onMcpIssued?: (threadId: ThreadId) => Effect.Effect<void>;
    readonly providerEnabled?: (id: ProviderInstanceId) => boolean;
    readonly additionalProviders?: readonly ServerProvider[];
    readonly providerSkills?: ServerProvider["skills"];
    readonly freshAdapterWrappers?: boolean;
    readonly adapters?:
      | readonly ProviderAdapter.ProviderAdapter["Service"][]
      | Effect.Effect<
          readonly ProviderAdapter.ProviderAdapter["Service"][],
          never,
          import("effect/Scope").Scope
        >;
    readonly settings?: Parameters<typeof ServerSettings.layerTest>[0];
    readonly schedulerTicked?: Queue.Queue<void>;
    readonly activation?: Effect.Effect<void>;
    readonly active?: boolean;
    readonly fileSystem?: FileSystem.FileSystem;
    readonly processSpawner?: ChildProcessSpawner.ChildProcessSpawner["Service"];
    readonly ptyAdapter?: Parameters<typeof TerminalManager.makeWithOptions>[0]["ptyAdapter"];
    readonly beforeAvatarUuid?: Effect.Effect<void>;
    readonly beforeProjectLookup?: (
      projectId: ProjectId,
    ) => Effect.Effect<void, ProjectStore.ProjectStoreV2Error>;
    readonly generateThreadTitle?: TextGeneration.TextGeneration["Service"]["generateThreadTitle"];
  },
) => {
  const sources = new Map<string, Effect.Effect<void>>();
  const schedulerTicked = options?.schedulerTicked;
  const scheduler =
    schedulerTicked === undefined
      ? Layer.succeed(Scheduler.Scheduler, {
          register: Effect.fnUntraced(function* <E, R>(
            name: string,
            work: Effect.Effect<void, E, R>,
          ) {
            const context = yield* Effect.context<R>();
            sources.set(name, work.pipe(Effect.provideContext(context), Effect.orDie));
          }),
        })
      : Layer.effect(
          Scheduler.Scheduler,
          Effect.map(Scheduler.Scheduler, (scheduler) => ({
            register: <E, R>(name: string, work: Effect.Effect<void, E, R>) =>
              scheduler.register(
                name,
                name === "y3-bots"
                  ? work.pipe(Effect.tap(() => Queue.offer(schedulerTicked, undefined)))
                  : work,
              ),
          })),
        ).pipe(Layer.provide(Scheduler.layer));
  const catalog = Layer.effect(
    ProviderRegistry.ProviderRegistry,
    Effect.map(ProviderRegistry.ProviderRegistry, (registry) => ({
      ...registry,
      getProviders: getProviders.pipe(
        Effect.map((providers) => [
          ...providers.map((provider) => ({
            ...provider,
            enabled: options?.providerEnabled?.(provider.instanceId) ?? provider.enabled,
            skills: options?.providerSkills ?? provider.skills,
          })),
          ...(options?.additionalProviders ?? []),
        ]),
      ),
    })),
  ).pipe(Layer.provide(ProviderRegistry.layerEmpty));
  const vcs = Layer.mergeAll(GitVcsDriver.layer, VcsDriverRegistry.layer).pipe(
    Layer.provideMerge(VcsProcess.layer),
  );
  const sourceControl = Layer.effect(
    SourceControlProviderRegistry.SourceControlProviderRegistry,
    SourceControlProviderRegistry.makeWithProviders([]),
  ).pipe(Layer.provide(TestSourceControlHost.layer()));
  const adapterLayer = ProviderAdapterRegistry.layerFromAdaptersEffect(
    Effect.isEffect(options?.adapters)
      ? options.adapters
      : Effect.succeed(options?.adapters ?? adapters),
  );
  const platform = Layer.mergeAll(
    vcs,
    ServerSettings.layerTest({
      newWorktreesStartFromOrigin: false,
      providerInstances: {
        [models[2].providerInstanceId]: {
          driver: ProviderDriverKind.make("opencode"),
          enabled: true,
        },
      },
      promptSuggestionsEnabled: false,
      mcpGatewayEnabled: true,
      ...options?.settings,
    }),
    ManagedPolicy.layerTest(),
    FeatureFlags.layer,
    ProcessRunner.layer,
    WorkspacePaths.layer,
    WorktreeSetupTracker.layer,
    enrichment,
    scheduler,
    catalog,
    ProviderInstanceRegistry.layerEmpty,
    ProviderContinuationRequests.layer,
    McpProviderSessions.layer,
    options?.liveMcpRegistry
      ? Layer.effect(
          McpSessionRegistry.McpSessionRegistry,
          McpSessionRegistry.__testing.make({ now: () => 0 }),
        ).pipe(
          Layer.provide(
            NodeHttpServer.layer(NodeHttp.createServer, { host: "127.0.0.1", port: 0 }),
          ),
          Layer.provide(
            Layer.effect(
              ServerEnvironment.ServerEnvironment,
              Effect.gen(function* () {
                const identity = yield* ServerEnvironment.ServerEnvironmentIdentity;
                return {
                  getEnvironmentId: identity.getEnvironmentId,
                  getDescriptor: identity.getEnvironmentId.pipe(
                    Effect.map((id) => descriptorOf(id, "Bot MCP test")),
                  ),
                };
              }),
            ).pipe(Layer.provide(ServerEnvironment.layerIdentity)),
          ),
        )
      : options?.onMcpThreadRevoked === undefined && options?.onMcpIssued === undefined
        ? McpSessionRegistryTestkit.layer
        : Layer.effect(
            McpSessionRegistry.McpSessionRegistry,
            Effect.map(McpSessionRegistry.McpSessionRegistry, (registry) => ({
              ...registry,
              issue: (input) =>
                registry
                  .issue(input)
                  .pipe(Effect.tap(() => options?.onMcpIssued?.(input.threadId) ?? Effect.void)),
              revokeThread: (threadId) =>
                registry
                  .revokeThread(threadId)
                  .pipe(Effect.andThen(options?.onMcpThreadRevoked?.(threadId) ?? Effect.void)),
            })),
          ).pipe(Layer.provide(McpSessionRegistryTestkit.layer)),
    McpGateway.layer.pipe(
      Layer.provide(McpClientOAuth.layer),
      Layer.provide(Layer.merge(ServerSecretStore.layer, FetchHttpClient.layer)),
    ),
    options?.freshAdapterWrappers
      ? Layer.effect(
          ProviderAdapterRegistry.ProviderAdapterRegistryV2,
          Effect.map(ProviderAdapterRegistry.ProviderAdapterRegistryV2, (registry) => ({
            ...registry,
            get: (id) => registry.get(id).pipe(Effect.map((adapter) => ({ ...adapter }))),
          })),
        ).pipe(Layer.provide(adapterLayer))
      : adapterLayer,
    Layer.succeed(
      ServerActivation,
      options?.activation ??
        (options?.active || schedulerTicked !== undefined ? Effect.void : Effect.never),
    ),
    Layer.succeed(ProjectSetupScriptRunner.ProjectSetupScriptRunner, {
      runForThread: () => Effect.succeed({ status: "no-script" }),
    }),
  ).pipe(
    Layer.provideMerge(Layer.succeed(ServerConfig.ServerConfig, config)),
    Layer.provideMerge(
      Layer.mergeAll(
        node,
        options?.fileSystem === undefined
          ? Layer.empty
          : Layer.succeed(FileSystem.FileSystem, options.fileSystem),
        options?.processSpawner === undefined
          ? Layer.empty
          : Layer.succeed(ChildProcessSpawner.ChildProcessSpawner, options.processSpawner),
      ),
    ),
  );
  const db = Sqlite.layerFromPath(config.dbPath).pipe(Layer.provide(node));
  const beforeProjectLookup = options?.beforeProjectLookup;
  const projectStore =
    beforeProjectLookup === undefined
      ? ProjectStore.layer
      : Layer.effect(
          ProjectStore.ProjectStoreV2,
          Effect.map(ProjectStore.ProjectStoreV2, (store) => ({
            ...store,
            get: (id, options) =>
              beforeProjectLookup(id).pipe(Effect.andThen(store.get(id, options))),
          })),
        ).pipe(Layer.provide(ProjectStore.layer));
  const stores = Layer.mergeAll(
    ProjectionStore.layer,
    ProjectStore.layer,
    CommandReceiptStore.layer,
    TaskFolderStore.layer,
    LayoutCommandApprovals.layer,
  );
  const vcsServices = Layer.mergeAll(
    CheckpointStore.layer,
    GitWorkflow.layerGitOnly,
    ProjectCloneTracker.layer.pipe(
      Layer.provide(SourceControlRepositoryService.layer),
      Layer.provide(sourceControl),
    ),
  );
  const workspacePolicy = RuntimePolicy.layerFromProjectStore.pipe(
    Layer.provide(WorkspaceFolders.layer),
    Layer.provide(AgentSourceControlEnvironment.layerNone),
  );
  const textLive = TextGeneration.layer.pipe(
    Layer.provide(
      Layer.mergeAll(sourceControl, ProviderInstallationGate.layer, FetchHttpClient.layer),
    ),
  );
  const generateThreadTitle = options?.generateThreadTitle;
  const text =
    generateThreadTitle === undefined
      ? textLive
      : Layer.effect(
          TextGeneration.TextGeneration,
          Effect.map(TextGeneration.TextGeneration, (service) => ({
            ...service,
            generateThreadTitle,
          })),
        ).pipe(Layer.provide(textLive));
  const project = RuntimeLayer.layerProjectService.pipe(Layer.provide(ThreadCommandExecutor.layer));
  const core = RuntimeLayer.layerCore.pipe(
    Layer.provideMerge(
      Layer.mergeAll(workspacePolicy, layerThreadWorktreeRestore, text, CommandOutputHub.layer),
    ),
    Layer.provideMerge(
      Layer.mergeAll(project, RuntimeLayer.layerEventSink, ThreadCommandExecutor.layer),
    ),
  );
  const terminals = Layer.effect(
    TerminalManager.TerminalManager,
    TerminalManager.makeWithOptions({
      logsDir: config.terminalLogsDir,
      ptyAdapter: options?.ptyAdapter ?? { spawn: () => Effect.die("Unexpected PTY") },
    }),
  );
  const crash = options?.dispatchCrash;
  const dispatches: CommandId[] = [];
  const threadSeam = Layer.effect(
    ThreadManagementService.ThreadManagementService,
    Effect.map(ThreadManagementService.ThreadManagementService, (threads) => ({
      ...threads,
      dispatch: (command) =>
        command.type === "thread.model-selection.set" &&
        command.commandId.startsWith("y3-bot-home-model:") &&
        options?.beforeHomeModelDispatch !== undefined
          ? options.beforeHomeModelDispatch(command).pipe(Effect.andThen(threads.dispatch(command)))
          : threads.dispatch(command),
      sendToThread: (input) => {
        if (!input.commandId.startsWith("y3-bot-run:")) return threads.sendToThread(input);
        if (options?.rejectBotDispatch?.())
          return Effect.fail(
            new Orchestrator.OrchestratorDispatchError({
              commandId: input.commandId,
              commandType: "message.dispatch",
            }),
          );
        const cut = Effect.die(`Test crash ${crash} dispatch`);
        return Effect.sync(() => dispatches.push(input.commandId)).pipe(
          Effect.andThen(crash === "before" ? cut : threads.sendToThread(input)),
          Effect.tap(() => (crash === "after" ? cut : Effect.void)),
        );
      },
    })),
  );
  const launch = ThreadLaunchService.layer.pipe(
    Layer.provideMerge(Layer.mergeAll(ManagedProjectFolders.layer, IdAllocator.layer, terminals)),
    Layer.provideMerge(threadSeam),
    Layer.provideMerge(Layer.merge(core, project)),
    Layer.provideMerge(TaskFolders.layer),
    Layer.provideMerge(vcsServices),
  );
  const scheduledTasks = ScheduledTaskService.layer.pipe(
    Layer.provideMerge(SecretRequests.layer),
    Layer.provide(
      Layer.merge(
        ServerSecretStore.layer,
        SecretResolver.layer({ drivers: [], secretProviders: Effect.succeed({}) }),
      ),
    ),
  );
  const beforeAvatarUuid = options?.beforeAvatarUuid;
  const botService =
    beforeAvatarUuid === undefined
      ? BotService.layer
      : BotService.layer.pipe(
          Layer.provide(
            Layer.effect(
              SecureRandom.SecureRandom,
              Effect.map(SecureRandom.SecureRandom, (random) => {
                function uuidV4(options?: {
                  readonly format?: "string" | undefined;
                }): Effect.Effect<string>;
                function uuidV4<Format extends "string" | "bytes">(options: {
                  readonly format: Format;
                }): Effect.Effect<Format extends "bytes" ? Uint8Array : string>;
                function uuidV4(options?: { readonly format?: "string" | "bytes" | undefined }) {
                  const result: Effect.Effect<string | Uint8Array> =
                    options?.format === "bytes"
                      ? random.uuidV4({ format: "bytes" })
                      : random.uuidV4();
                  return Effect.andThen(beforeAvatarUuid!, result);
                }
                return { ...random, uuidV4 };
              }),
            ),
          ),
        );
  const layer = BotRpc.layer(avatarSession, [AuthSettingsWriteScope]).pipe(
    Layer.provideMerge(Layer.merge(botService, scheduledTasks)),
    Layer.provideMerge(launch),
    Layer.provideMerge(
      Layer.merge(BotBridge.layerWithProjectStore(projectStore), ServerSecretStore.layer).pipe(
        Layer.provideMerge(ServerEnvironment.layerIdentity),
      ),
    ),
    Layer.provideMerge(stores),
    Layer.provideMerge(RuntimeLayer.layerEventInfrastructure),
    Layer.provideMerge(db),
    Layer.provideMerge(platform),
  );
  const tickSource = (name: string) =>
    Effect.suspend(() => sources.get(name) ?? Effect.die(`${name} did not register`));
  return { layer, sources, tick: tickSource("y3-bots"), tickSource, dispatches };
};

const fixtureMcpHttp = {
  enabled: true,
  transport: { type: "http", url: "https://notes.example.test/mcp", headers: [] },
} as const;

const botInput = (hostEnvironmentId: BotCreateInput["hostEnvironmentId"], name = "Atlas") =>
  ({
    hostEnvironmentId,
    name,
    avatar: { kind: "emoji", value: "🧭" },
    defaultModelSelection: models[0],
    permissionCeiling: "read-only",
    workspaceMode: "isolated",
    soul: "Atlas instructions",
  }) satisfies BotCreateInput;

const getBots = BotService.BotService.pipe(
  Effect.map((service) => {
    if (service === null) throw new Error("Bots are disabled in an enabled test");
    return service;
  }),
);

const initGitProject = Effect.fnUntraced(function* (id = "bot-git-project", checkout?: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const git = yield* GitVcsDriver.GitVcsDriver;
  const projects = yield* ProjectService.ProjectService;
  const workspaceRoot = checkout ?? (yield* fs.makeTempDirectoryScoped({ prefix: "y3-bot-repo-" }));
  yield* git.execute({ operation: "test.init", cwd: workspaceRoot, args: ["init", "-b", "main"] });
  yield* fs.writeFileString(path.join(workspaceRoot, "README.md"), "Initial Git fixture\n");
  yield* git.execute({ operation: "test.add", cwd: workspaceRoot, args: ["add", "README.md"] });
  yield* git.execute({
    operation: "test.commit",
    cwd: workspaceRoot,
    args: [
      "-c",
      "user.name=Bot Test",
      "-c",
      "user.email=bot@example.test",
      "-c",
      "commit.gpgsign=false",
      "-c",
      "core.hooksPath=/dev/null",
      "commit",
      "-m",
      "Initial commit",
    ],
  });
  return yield* projects.create({
    projectId: ProjectId.make(id),
    commandId: CommandId.make(`create:${id}`),
    title: "Git fixture",
    workspaceRoot,
  });
});

const waitFor = Effect.fnUntraced(function* (
  threadId: ThreadId,
  afterSequence: number,
  predicate: (event: OrchestrationV2DomainEvent) => boolean,
) {
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  yield* orchestrator.streamDomainEventsFrom(afterSequence).pipe(
    Stream.filter((event) => event.threadId === threadId && predicate(event)),
    Stream.runHead,
  );
});

const scripted = (
  index: 0 | 1 | 2,
  cwd: string,
  turns: McpToolkitSupport.ScriptedStartedTurn[],
  onInterrupt?: (input: ProviderAdapter.ProviderAdapterInterruptInput) => Effect.Effect<void>,
) => ({
  botCapabilities: verifiedBotCapabilities,
  ...McpToolkitSupport.makeScriptedProviderAdapter({
    instanceId: models[index].providerInstanceId,
    model: models[index].model,
    driver: adapters[index]!.driver,
    capabilities: CodexProviderCapabilities,
    cwd,
    turns,
    ...(onInterrupt === undefined ? {} : { onInterrupt }),
  }),
});

const emitRequest = Effect.fnUntraced(function* (
  started: McpToolkitSupport.ScriptedStartedTurn,
  kind: "command" | "user_input",
  providerSessionId: ProviderSessionId,
  suffix: string = kind,
) {
  const { turn, events } = started;
  const id = RuntimeRequestId.make(`request:${turn.runId}:${suffix}`);
  yield* Queue.offer(events, {
    type: "runtime_request.updated",
    driver: turn.providerThread.driver,
    runtimeRequest: {
      id,
      nodeId: turn.rootNodeId,
      providerTurnId: ProviderTurnId.make(`provider-turn:${turn.attemptId}`),
      nativeRequestRef: null,
      kind,
      status: "pending",
      responseCapability: { type: "live", providerSessionId },
      createdAt: yield* DateTime.now,
      resolvedAt: null,
    },
  });
  return id;
});

const emitAnswer = Effect.fnUntraced(function* (
  started: McpToolkitSupport.ScriptedStartedTurn,
  text: string,
) {
  const { turn, events } = started;
  const now = yield* DateTime.now;
  yield* Queue.offer(events, {
    type: "message.updated",
    driver: turn.providerThread.driver,
    message: {
      id: MessageId.make(`assistant:${turn.attemptId}`),
      threadId: turn.threadId,
      runId: turn.runId,
      nodeId: turn.rootNodeId,
      role: "assistant",
      text,
      attachments: [],
      streaming: false,
      createdAt: now,
      updatedAt: now,
      createdBy: "agent",
      creationSource: "provider",
    },
  });
});

const finishTurn = Effect.fnUntraced(function* (
  started: McpToolkitSupport.ScriptedStartedTurn,
  text: string,
) {
  const { turn, events } = started;
  const driver = turn.providerThread.driver;
  const now = yield* DateTime.now;
  const providerTurnId = ProviderTurnId.make(`provider-turn:${turn.attemptId}`);
  yield* Queue.offer(events, {
    type: "turn_item.updated",
    driver,
    turnItem: {
      id: TurnItemId.make(`assistant:${turn.attemptId}`),
      threadId: turn.threadId,
      runId: turn.runId,
      nodeId: turn.rootNodeId,
      providerThreadId: turn.providerThread.id,
      providerTurnId,
      nativeItemRef: null,
      parentItemId: null,
      ordinal: 1,
      status: "completed",
      title: null,
      startedAt: now,
      completedAt: now,
      updatedAt: now,
      type: "assistant_message",
      messageId: MessageId.make(`assistant:${turn.attemptId}`),
      text,
      streaming: false,
    },
  });
  yield* Queue.offer(events, {
    type: "turn.terminal",
    driver,
    providerThreadId: turn.providerThread.id,
    providerTurnId,
    runOrdinal: turn.runOrdinal,
    status: "completed",
    failure: null,
    threadDisposition: "reusable",
  });
});

const expectCode = <A, E, R>(effect: Effect.Effect<A, E, R>, code: string) =>
  effect.pipe(
    Effect.result,
    Effect.map((result) => {
      expect(result).toMatchObject({ _tag: "Failure", failure: { _tag: "Y3BotsError", code } });
    }),
  );

const nativeMessage = (
  threadId: ThreadId,
  id: string,
  message:
    | string
    | {
        readonly text: string;
        readonly titleSeed?: string;
        readonly context?: OrchestrationMessageContext;
      } = id,
  modelSelection?: ReturnType<typeof BotBridge.toModelSelection>,
  expectedAuthorityEpoch?: number,
  freshContext?: true,
) =>
  ThreadManagementService.withCreationProvenance(
    {
      type: "message.dispatch",
      threadId,
      commandId: CommandId.make(id),
      messageId: MessageId.make(id),
      ...(typeof message === "string" ? { text: message } : message),
      attachments: [],
      dispatchMode: { type: "queue_after_active" },
      createdBy: "user",
      creationSource: "web",
      ...(modelSelection === undefined ? {} : { modelSelection }),
      ...(expectedAuthorityEpoch === undefined ? {} : { expectedAuthorityEpoch }),
      ...(freshContext === undefined ? {} : { freshContext }),
    },
    { createdBy: "user", creationSource: "web" },
  );

const scheduled = (botId: BotUpsertAutomationInput["botId"]) =>
  ({
    botId,
    name: "Morning inventory",
    prompt: "Take inventory without writing anything.",
    timezone: "Asia/Shanghai",
    scheduleKind: "recurring",
    schedule: { type: "fixed_time", timeOfDay: "09:00" },
    destination: { type: "home" },
    enabled: true,
    bounds: { maxTurns: 1, maxElapsedMs: 60_000, maxConcurrentWorkers: 0, maxQueueDepth: 1 },
    offlinePolicy: "skip_notify",
  }) satisfies BotUpsertAutomationInput;

it.effect("keeps the Bot directory lazy and only registers the Bot scheduler when enabled", () =>
  Effect.gen(function* () {
    const config = yield* makeConfig;
    const path = yield* Path.Path;
    const fs = yield* FileSystem.FileSystem;
    for (const botsEnabled of [false, true]) {
      const runtime = harness({ ...config, botsEnabled });
      yield* Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const botTables =
          yield* sql`SELECT name FROM sqlite_master WHERE type = 'table' AND name GLOB 'y3_bot_*'`;
        expect(botTables.length > 0).toBe(botsEnabled);
        for (const name of [
          "y3_bot_create_receipts",
          "y3_bot_job_launch_receipts",
          "y3_bot_home_job_reports",
          "y3_bot_chat_deletion_jobs",
        ]) {
          expect(botTables.some((table) => table.name === name)).toBe(botsEnabled);
        }
        expect(runtime.sources.has("y3-bots")).toBe(botsEnabled);
        const bots = yield* BotService.BotService;
        if (bots !== null) expect((yield* bots.list()).bots).toEqual([]);
        if (!botsEnabled) {
          expect(
            yield* sql`SELECT name FROM sqlite_master WHERE type = 'trigger' AND name GLOB 'y3_bot_*'`,
          ).toEqual([]);
          const client = yield* RpcTest.makeClient(Y3BotsRpcGroup);
          const identity = yield* ServerEnvironment.ServerEnvironmentIdentity;
          const botId = BotId.make("missing-bot");
          const chat = { botId, chatId: BotChatId.make("missing-chat") };
          const memory = { botId, path: "SOUL.md" } as const;
          const revisionId = BotMemoryRevisionId.make("missing-revision");
          const automation = { botId, automationId: BotAutomationId.make("missing-automation") };
          const clientRequestId = BotClientRequestId.make("disabled-request");
          const threadId = ThreadId.make("disabled-assignment");
          const assignment = { threadId, clientRequestId, expectedAuthorityEpoch: 0 };
          const projectScope = { botId, projectId: ProjectId.make("missing-project") };
          const calls: Record<
            (typeof rpc)[keyof typeof rpc],
            Effect.Effect<unknown, Y3BotsError>
          > = {
            [rpc.confirmJobHostAccess]: client[rpc.confirmJobHostAccess]({
              ...chat,
              requestId: "missing-grant",
              expectedScopeEpoch: 0,
              expectedJobGeneration: 0,
              expectedUpdatedAt: "2026-01-01T00:00:00.000Z",
            }),
            [rpc.denyJobHostAccess]: client[rpc.denyJobHostAccess]({
              ...chat,
              requestId: "missing-grant",
            }),
            [rpc.revokeJobHostAccess]: client[rpc.revokeJobHostAccess](chat),
            [rpc.retryMcpRuntime]: client[rpc.retryMcpRuntime]({ botId }),
            [rpc.grantHostAccess]: client[rpc.grantHostAccess]({
              botId,
              confirmed: true,
              expectedUpdatedAt: "2026-01-01T00:00:00.000Z",
            }),
            [rpc.revokeHostAccess]: client[rpc.revokeHostAccess]({
              botId,
              expectedUpdatedAt: "2026-01-01T00:00:00.000Z",
            }),
            [rpc.authorizeProject]: client[rpc.authorizeProject]({
              ...projectScope,
              confirmed: true,
            }),
            [rpc.revokeProjectAuthorization]: client[rpc.revokeProjectAuthorization](projectScope),
            [rpc.previewThreadAssignment]: client[rpc.previewThreadAssignment]({ threadId }),
            [rpc.getDeletionReport]: client[rpc.getDeletionReport]({ jobId: "missing-job" }),
            [rpc.listDeletionReports]: client[rpc.listDeletionReports]({ botId }),
            [rpc.listEligibleBotsForProject]: client[rpc.listEligibleBotsForProject]({ threadId }),
            [rpc.assignThread]: client[rpc.assignThread]({
              ...assignment,
              botId,
              expectedConfirmationVersion: "disabled",
            }),
            [rpc.unassignThread]: client[rpc.unassignThread]({
              ...assignment,
              expectedChatId: chat.chatId,
            }),
            [rpc.transferThread]: client[rpc.transferThread]({
              ...assignment,
              expectedChatId: chat.chatId,
              targetBotId: botId,
              expectedConfirmationVersion: "disabled",
            }),
            [rpc.subscribeIndex]: client[rpc.subscribeIndex]({}).pipe(Stream.runHead),
            [rpc.list]: client[rpc.list]({}),
            [rpc.get]: client[rpc.get]({ botId }),
            [rpc.checkMcpCompatibility]: client[rpc.checkMcpCompatibility]({ selectedServers: [] }),
            [rpc.checkSkillCompatibility]: client[rpc.checkSkillCompatibility]({
              selectedSkills: [],
            }),
            [rpc.create]: client[rpc.create](botInput(yield* identity.getEnvironmentId)),
            [rpc.getCreateReceipt]: client[rpc.getCreateReceipt]({ clientRequestId }),
            [rpc.update]: client[rpc.update]({ botId, name: "New name" }),
            [rpc.pause]: client[rpc.pause]({ botId }),
            [rpc.resume]: client[rpc.resume]({ botId }),
            [rpc.archive]: client[rpc.archive]({ botId }),
            [rpc.restore]: client[rpc.restore]({ botId }),
            [rpc.delete]: client[rpc.delete]({ botId, confirmName: "Atlas" }),
            [rpc.createChat]: client[rpc.createChat]({ botId, title: "Job" }),
            [rpc.renameChat]: client[rpc.renameChat]({ ...chat, title: "Unavailable" }),
            [rpc.previewDeleteChat]: client[rpc.previewDeleteChat](chat),
            [rpc.deleteChat]: client[rpc.deleteChat]({
              ...chat,
              clientRequestId,
              impactVersion: "unavailable",
            }),
            [rpc.getChatDeletionReport]: client[rpc.getChatDeletionReport](chat),
            [rpc.archiveChat]: client[rpc.archiveChat](chat),
            [rpc.pauseJob]: client[rpc.pauseJob](chat),
            [rpc.resumeJob]: client[rpc.resumeJob]({ ...chat, text: "Resume" }),
            [rpc.cancelJob]: client[rpc.cancelJob](chat),
            [rpc.reopenJob]: client[rpc.reopenJob](chat),
            [rpc.restoreChat]: client[rpc.restoreChat](chat),
            [rpc.markChatRead]: client[rpc.markChatRead]({
              ...chat,
              readThrough: "2026-08-03T01:00:00.000Z",
            }),
            [rpc.migrateChatRuntime]: client[rpc.migrateChatRuntime]({
              ...chat,
              modelSelection: models[1],
            }),
            [rpc.sendChatMessage]: client[rpc.sendChatMessage]({
              ...chat,
              clientRequestId,
              text: "Hello",
            }),
            [rpc.grantThreadReferenceDelivery]: client[rpc.grantThreadReferenceDelivery]({
              botId,
              referenceId: BotThreadReferenceId.make("missing"),
            }),
            [rpc.revokeThreadReference]: client[rpc.revokeThreadReference]({
              botId,
              referenceId: BotThreadReferenceId.make("missing"),
            }),
            [rpc.recordAcceptanceVerdict]: client[rpc.recordAcceptanceVerdict]({
              botId,
              deliveryId: BotAcceptanceDeliveryId.make("missing"),
              verdict: "approved",
            }),
            [rpc.setChatInteractionMode]: client[rpc.setChatInteractionMode]({
              ...chat,
              interactionMode: "plan",
            }),
            [rpc.listTasks]: client[rpc.listTasks]({ botId }),
            [rpc.listMemoryFiles]: client[rpc.listMemoryFiles]({ botId }),
            [rpc.readMemoryFile]: client[rpc.readMemoryFile](memory),
            [rpc.writeMemoryFile]: client[rpc.writeMemoryFile]({
              ...memory,
              expectedRevision: revisionId,
              content: "Edit",
            }),
            [rpc.createMemoryTopic]: client[rpc.createMemoryTopic]({
              botId,
              slug: BotMemoryTopicSlug.make("notes"),
              content: "Note",
            }),
            [rpc.listMemoryRevisions]: client[rpc.listMemoryRevisions](memory),
            [rpc.getMemoryRevision]: client[rpc.getMemoryRevision]({ ...memory, revisionId }),
            [rpc.rollbackMemoryFile]: client[rpc.rollbackMemoryFile]({
              ...memory,
              revisionId,
              expectedRevision: revisionId,
            }),
            [rpc.upsertAutomation]: client[rpc.upsertAutomation](scheduled(botId)),
            [rpc.deleteAutomation]: client[rpc.deleteAutomation](automation),
            [rpc.setAutomationEnabled]: client[rpc.setAutomationEnabled]({
              ...automation,
              enabled: false,
            }),
            [rpc.runAutomationNow]: client[rpc.runAutomationNow]({
              ...automation,
              clientRequestId,
            }),
            [rpc.listRuns]: client[rpc.listRuns]({ botId }),
            [rpc.stopRun]: client[rpc.stopRun]({ botId, runId: BotRunId.make("missing-run") }),
            [rpc.delegateWorker]: client[rpc.delegateWorker]({
              ...chat,
              clientRequestId,
              title: "Worker",
              prompt: "Work",
              modelSelection: models[1],
            }),
            [rpc.stopWorker]: client[rpc.stopWorker]({
              botId,
              workerId: BotWorkerId.make("missing-worker"),
            }),
            [rpc.listRolePresets]: client[rpc.listRolePresets]({}),
            [rpc.upsertRolePreset]: client[rpc.upsertRolePreset]({
              name: "Scout",
              description: "",
              avatar: { kind: "lucide", name: "bot", color: "sky" },
            }),
            [rpc.duplicateRolePreset]: client[rpc.duplicateRolePreset]({
              id: BotRolePresetId.make("scout"),
            }),
            [rpc.deleteRolePreset]: client[rpc.deleteRolePreset]({
              id: BotRolePresetId.make("scout"),
            }),
            [rpc.getAvatarCapabilities]: client[rpc.getAvatarCapabilities]({}),
            [rpc.saveImageGenConfig]: client[rpc.saveImageGenConfig]({
              mode: "builtin_local",
              apiKeyAction: "keep",
            }),
            [rpc.testImageGenConfig]: client[rpc.testImageGenConfig]({}),
            [rpc.uploadAvatarImage]: client[rpc.uploadAvatarImage]({
              mimeType: "image/png",
              base64: "AA==",
            }),
            [rpc.generateAvatarCandidates]: client[rpc.generateAvatarCandidates]({
              prompt: "Robot",
              source: "builtin_local",
            }),
            [rpc.cancelAvatarGeneration]: client[rpc.cancelAvatarGeneration]({
              requestId: BotClientRequestId.make("cancel-avatar"),
            }),
            [rpc.listAvatarProposals]: client[rpc.listAvatarProposals]({ botId }),
            [rpc.applyAvatarProposal]: client[rpc.applyAvatarProposal]({
              botId,
              proposalId: BotAvatarProposalId.make("avatar"),
              candidateId: BotAvatarCandidateId.make("sample"),
              expectedAuthVersion: 0,
              expectedUpdatedAt: "2026-08-03T01:00:00.000Z",
            }),
            [rpc.discardAvatarProposal]: client[rpc.discardAvatarProposal]({
              botId,
              proposalId: BotAvatarProposalId.make("avatar"),
            }),
            [rpc.undoAvatarChange]: client[rpc.undoAvatarChange]({
              botId,
              proposalId: BotAvatarProposalId.make("avatar"),
            }),
            [rpc.listCreateProposals]: client[rpc.listCreateProposals]({}),
            [rpc.confirmCreateProposal]: client[rpc.confirmCreateProposal]({
              proposalId: BotCreateProposalId.make("create"),
            }),
            [rpc.cancelCreateProposal]: client[rpc.cancelCreateProposal]({
              proposalId: BotCreateProposalId.make("create"),
            }),
          };
          for (const call of Object.values(calls))
            yield* expectCode(call.pipe(Effect.asVoid), "disabled");
          expect(
            yield* sql`SELECT name FROM sqlite_master WHERE type = 'table' AND name GLOB 'y3_bot_*'`,
          ).toEqual([]);
        }
        expect(yield* fs.exists(path.join(config.baseDir, "bots"))).toBe(false);
      }).pipe(Effect.provide(runtime.layer), Effect.scoped);
    }
  }).pipe(Effect.provide(node)),
);

it.effect(
  "replays a Bot create exactly once across concurrent project creation and Bot deletion",
  () =>
    Effect.gen(function* () {
      const config = yield* makeConfig;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const provisioning = yield* Deferred.make<Context.Context<never>>();
      const release = yield* Deferred.make<void>();
      const runtime = harness(config, {
        fileSystem: {
          ...fs,
          makeDirectory: (directory, options) =>
            (path.basename(directory) === "workspace"
              ? Effect.context().pipe(
                  Effect.flatMap((context) => Deferred.succeed(provisioning, context)),
                  Effect.andThen(Deferred.await(release)),
                )
              : Effect.void
            ).pipe(Effect.andThen(fs.makeDirectory(directory, options))),
        },
      });
      yield* Effect.gen(function* () {
        const bots = yield* getBots;
        const identity = yield* ServerEnvironment.ServerEnvironmentIdentity;
        const projects = yield* ProjectService.ProjectService;
        const clientRequestId = BotClientRequestId.make("create-atlas");
        const key = { clientRequestId };
        const input = { ...botInput(yield* identity.getEnvironmentId), ...key };
        expect(yield* bots.getCreateReceipt(key)).toEqual({ status: "missing" });

        const creating = yield* bots.create(input).pipe(Effect.forkScoped);
        yield* Effect.addFinalizer(() => Deferred.succeed(release, undefined));
        const context = yield* Deferred.await(provisioning);
        const sql = yield* SqlClient.SqlClient;
        expect(Context.getOption(context, sql.transactionService)).toEqual(Option.none());
        const ordinaryProject = yield* projects.create({
          projectId: ProjectId.make("ordinary-project"),
          commandId: CommandId.make("create-ordinary-project"),
          title: "Ordinary project",
          workspaceRoot: config.baseDir,
        });
        const lookup = yield* bots
          .getCreateReceipt(key)
          .pipe(Effect.forkScoped({ startImmediately: true }));
        const pending = lookup.pollUnsafe();
        yield* Deferred.succeed(release, undefined);
        expect(pending).toBeUndefined();
        const created = yield* Fiber.join(creating);
        expect(yield* Fiber.join(lookup)).toEqual({ status: "created", bot: created });

        expect(yield* bots.create({ ...input, enabledSkills: [], role: "" })).toEqual(created);
        yield* expectCode(bots.create({ ...input, name: "Different" }), "conflict");
        expect((yield* bots.list()).bots.map(({ id }) => id)).toEqual([created.bot.id]);
        expect(new Set((yield* projects.listShells()).map(({ id }) => id))).toEqual(
          new Set([created.bot.backingProjectId, ordinaryProject.id]),
        );

        yield* bots.archive({ botId: created.bot.id });
        const archived = yield* bots.get({ botId: created.bot.id });
        expect(yield* bots.getCreateReceipt(key)).toEqual({ status: "created", bot: archived });
        expect(yield* bots.create(input)).toEqual(archived);
        yield* bots.remove({ botId: created.bot.id, confirmName: created.bot.name });
        expect(yield* bots.getCreateReceipt(key)).toEqual({
          status: "deleted",
          botId: created.bot.id,
        });
        const projectsAfterDelete = yield* projects.listShells();
        yield* expectCode(bots.create(input), "deleted");
        expect((yield* bots.list()).bots).toEqual([]);
        expect(yield* projects.listShells()).toEqual(projectsAfterDelete);
      }).pipe(Effect.provide(runtime.layer));
    }).pipe(Effect.provide(node)),
);

it.effect("rolls back failed Bot provisioning and allows a retry with the same request ID", () =>
  Effect.gen(function* () {
    const config = yield* makeConfig;
    yield* Effect.gen(function* () {
      const bots = yield* getBots;
      const identity = yield* ServerEnvironment.ServerEnvironmentIdentity;
      const projects = yield* ProjectService.ProjectService;
      const sql = yield* SqlClient.SqlClient;
      const key = { clientRequestId: BotClientRequestId.make("retry-atlas") };
      const input = { ...botInput(yield* identity.getEnvironmentId), ...key };
      yield* sql`CREATE TRIGGER fail_home_launch BEFORE INSERT ON y3_bot_owned_threads
        BEGIN SELECT RAISE(ABORT, 'injected Home Chat launch failure'); END`;
      yield* expectCode(bots.create(input), "unavailable");
      expect(yield* bots.getCreateReceipt(key)).toEqual({ status: "missing" });
      expect(yield* projects.listShells()).toEqual([]);
      expect(yield* sql`SELECT thread_id FROM y3_bot_owned_threads`).toEqual([]);
      expect(
        yield* sql`SELECT thread_id FROM orchestration_v2_projection_threads WHERE deleted_at IS NULL`,
      ).toEqual([]);
      yield* sql`DROP TRIGGER fail_home_launch`;

      yield* sql`CREATE TRIGGER fail_create_receipt AFTER INSERT ON y3_bot_create_receipts
        BEGIN SELECT RAISE(FAIL, 'injected receipt write failure'); END`;

      yield* expectCode(bots.create(input), "internal");
      expect(yield* bots.getCreateReceipt(key)).toEqual({ status: "missing" });
      expect((yield* bots.list()).bots).toEqual([]);
      expect(yield* projects.listShells()).toEqual([]);
      expect(yield* sql`SELECT id FROM y3_bot_chats`).toEqual([]);

      yield* sql`DROP TRIGGER fail_create_receipt`;
      const created = yield* bots.create(input);
      expect(yield* bots.getCreateReceipt(key)).toEqual({ status: "created", bot: created });
    }).pipe(Effect.provide(harness(config).layer));
  }).pipe(Effect.provide(node)),
);

const downgradeWorkerSchemaToV8 = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`DROP INDEX y3_bot_run_worker_message`;
  yield* sql`DROP INDEX y3_bot_unpublished_worker_runs`;
  yield* sql`DROP INDEX y3_bot_published_worker_runs`;
  yield* sql`DROP INDEX y3_bot_unsettled_workers`;
  yield* sql`DROP INDEX IF EXISTS y3_bot_runs_latest_job_result`;
  yield* sql`ALTER TABLE y3_bot_runs DROP COLUMN worker_id`;
  yield* sql`ALTER TABLE y3_bot_runs DROP COLUMN native_run_id`;
  yield* sql`ALTER TABLE y3_bot_runs DROP COLUMN root_message_id`;
  yield* sql`ALTER TABLE y3_bot_runs DROP COLUMN published_at`;
  yield* sql`ALTER TABLE y3_bot_workers DROP COLUMN latest_followup_run_id`;
  yield* sql`ALTER TABLE y3_bot_workers DROP COLUMN authority_revoked`;
  yield* sql`ALTER TABLE y3_bot_chats DROP COLUMN revocation_generation`;
  yield* sql`DELETE FROM y3_bot_migrations WHERE version IN (9, 23)`;
});

it.effect("keeps v8 archived chat Workers revoked after upgrading and restoring the chat", () =>
  Effect.gen(function* () {
    const config = yield* makeConfig;
    const workerThreadId = ThreadId.make(`${BotBridge.BOT_WORKER_THREAD_PREFIX}archived-v8`);
    const workerId = BotWorkerId.make("archived-v8");
    const input = yield* Effect.gen(function* () {
      const bots = yield* getBots;
      const identity = yield* ServerEnvironment.ServerEnvironmentIdentity;
      const sql = yield* SqlClient.SqlClient;
      const { bot } = yield* bots.create(botInput(yield* identity.getEnvironmentId));
      const job = yield* bots.createChat({ botId: bot.id, title: "Archived in v8" });
      const input = { botId: bot.id, chatId: job.id };
      yield* bots.archiveChat(input);
      yield* downgradeWorkerSchemaToV8;
      yield* sql`INSERT INTO y3_bot_workers (id, bot_id, chat_id, origin_thread_id,
        task_id, worker_thread_id, title, provider_instance_id, model, permission_ceiling,
        status, created_at, updated_at, auth_version)
        VALUES (${workerId}, ${bot.id}, ${job.id}, ${job.threadId}, 'archived-task',
          ${workerThreadId}, 'Legacy worker', ${models[0].providerInstanceId}, ${models[0].model},
          'approval-required', 'completed', ${job.createdAt}, ${job.updatedAt}, ${bot.authVersion})`;
      yield* sql`INSERT INTO y3_bot_owned_threads (thread_id) VALUES (${workerThreadId})`;
      return input;
    }).pipe(Effect.provide(harness(config).layer), Effect.scoped);
    yield* Effect.gen(function* () {
      const bots = yield* getBots;
      const workers = yield* makeWorkerStore;
      const bridge = yield* BotBridge.BotExecutionBridge;
      expect(yield* bots.restoreChat(input)).toMatchObject({ status: "active" });
      expect(yield* workers.find(input.botId, workerId)).toMatchObject({ authorityRevoked: 1 });
      yield* expectCode(
        bridge.beforeDispatch(nativeMessage(workerThreadId, "after-v8-restore")),
        "forbidden",
      );
    }).pipe(Effect.provide(harness(config).layer), Effect.scoped);
  }).pipe(Effect.provide(node)),
);

it.effect("upgrades live v9 chat children and preserves their cascade targets", () =>
  Effect.gen(function* () {
    const config = yield* makeConfig;
    yield* Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      // Seed with the real pre-assignment DDL rather than dropping columns from v10.
      yield* sql`CREATE TABLE y3_bot_migrations (version INTEGER PRIMARY KEY NOT NULL)`;
      for (const [index, migration] of [
        migration1,
        migration2,
        migration3,
        migration4,
        migration5,
        migration6,
        migration7,
        migration8,
        migration9,
      ].entries()) {
        yield* migration;
        yield* sql`INSERT INTO y3_bot_migrations VALUES (${index + 1})`;
      }
      yield* sql`INSERT INTO y3_bot_bots
        (id, name, avatar, role, status, host_environment_id, workspace_mode,
          default_model_selection, permission_ceiling, enabled_skills, enabled_mcp_servers,
          home_chat_id, auth_version, created_at, updated_at)
        VALUES ('v9', 'v9', '{}', 'test', 'active', 'fixture', 'project', '{}', 'read-only', '[]', '[]', 'home', 4, 'created', 'updated')`;
      yield* sql`INSERT INTO y3_bot_chats
        (id, bot_id, kind, title, thread_id, workspace_label, frozen_model_selection,
          permission_ceiling, status, created_at, updated_at, revocation_generation)
        VALUES ('home', 'v9', 'home', 'Home', 'home-thread', 'test', '{}', 'read-only', 'active', 'created', 'updated', 3)`;
      yield* sql`INSERT INTO y3_bot_workers
        (id, bot_id, chat_id, origin_thread_id, worker_thread_id, title, provider_instance_id,
          model, permission_ceiling, status, created_at, updated_at, latest_followup_run_id)
        VALUES ('worker', 'v9', 'home', 'home-thread', 'worker-thread', 'Worker', 'codex', 'test', 'read-only', 'completed', 'created', 'updated', 'run')`;
      yield* sql`INSERT INTO y3_bot_runs
        (id, bot_id, chat_id, target_thread_id, trigger_kind, occurrence_id, command_id,
          message_id, status, config_snapshot_json, created_at, updated_at, worker_id, root_message_id)
        VALUES ('run', 'v9', 'home', 'worker-thread', 'manual', 'occurrence', 'command', 'message', 'completed', '{}', 'created', 'updated', 'worker', 'root-message')`;
      yield* sql`INSERT INTO y3_bot_native_message_authorizations VALUES ('home-thread', 'message', 'home', 4)`;
      const children = ["y3_bot_workers", "y3_bot_runs", "y3_bot_native_message_authorizations"];
      const readChildren = Effect.forEach(children, (table) => sql`SELECT * FROM ${sql(table)}`);
      const before = yield* readChildren;
      yield* BotStore.migrate();
      expect(
        yield* sql`SELECT version FROM y3_bot_migrations ORDER BY version DESC LIMIT 1`,
      ).toEqual([{ version: 24 }]);
      const plan = yield* sql<{ detail: string }>`EXPLAIN QUERY PLAN
        SELECT status, COALESCE(result_summary, error_message, status) AS summary,
          COALESCE(finished_at, updated_at) AS at FROM y3_bot_runs
        WHERE bot_id = 'v9' AND chat_id = 'home' AND worker_id IS NULL
          AND status IN ('completed', 'failed', 'stopped', 'skipped')
        ORDER BY COALESCE(finished_at, updated_at) DESC, rowid DESC LIMIT 1`;
      expect(plan.some(({ detail }) => detail.includes("y3_bot_runs_latest_job_result"))).toBe(
        true,
      );
      expect(yield* readChildren).toEqual([
        before[0],
        [
          {
            ...before[1]?.[0],
            source: "worker",
            originating_home_message_id: null,
            home_cycle_index: null,
          },
        ],
        before[2],
      ]);
      expect(
        yield* sql`SELECT revocation_generation, authority_epoch, detached_at FROM y3_bot_chats`,
      ).toEqual([{ revocation_generation: 3, authority_epoch: null, detached_at: null }]);
      expect(yield* sql`PRAGMA foreign_key_check`).toEqual([]);
      yield* sql`DELETE FROM y3_bot_chats WHERE id = 'home'`;
      expect(yield* readChildren).toEqual([[], [], []]);
    }).pipe(Effect.provide(Sqlite.layerFromPath(config.dbPath)), Effect.scoped);
  }).pipe(Effect.provide(node)),
);

it.effect("migrates an existing Bot database without changing Bot identity", () =>
  Effect.gen(function* () {
    const config = yield* makeConfig;
    const simulateOldVersion = Effect.gen(function* () {
      const bots = yield* getBots;
      const identity = yield* ServerEnvironment.ServerEnvironmentIdentity;
      const host = yield* identity.getEnvironmentId;
      const {
        bot,
        chats: [home],
      } = yield* bots.create(botInput(host));
      const removed = yield* bots.create(botInput(host, "Legacy removed Bot"));
      const removedThreadId = removed.chats[0]!.threadId;
      const sql = yield* SqlClient.SqlClient;
      yield* sql`DELETE FROM y3_bot_bots WHERE id = ${removed.bot.id}`;
      yield* sql`DROP TABLE y3_bot_role_presets`;
      yield* sql`DROP TRIGGER y3_bot_reference_project_revoked`;
      yield* sql`DROP TRIGGER y3_bot_reference_project_closed`;
      yield* sql`DROP TRIGGER y3_bot_reference_bot_revoked`;
      yield* sql`DROP TRIGGER y3_bot_reference_target_closed`;
      yield* sql`DROP TRIGGER y3_bot_reference_target_assigned`;
      yield* sql`DROP TRIGGER y3_bot_reference_target_reassigned`;
      yield* sql`DROP TRIGGER y3_bot_acceptance_target_finished`;
      yield* sql`DROP TABLE y3_bot_acceptance_deliveries`;
      yield* sql`DROP TABLE y3_bot_thread_reference_grants`;
      yield* sql`DROP TABLE y3_bot_image_gen_config`;
      yield* sql`DROP TABLE y3_bot_avatar_assets`;
      yield* sql`DROP TABLE y3_bot_avatar_proposals`;
      yield* sql`DROP TABLE y3_bot_avatar_history`;
      yield* sql`DROP TABLE y3_bot_create_proposals`;
      yield* sql`DROP TABLE y3_bot_deleted_backing_projects`;
      yield* sql`DROP TRIGGER y3_bot_reject_deleted_thread_event`;
      yield* sql`DROP TRIGGER y3_bot_reject_deleted_thread_receipt`;
      yield* sql`DROP TRIGGER y3_bot_reject_non_drain_receipt`;
      yield* sql`DROP TABLE y3_bot_deleted_threads`;
      yield* sql`DROP TRIGGER y3_bot_reject_tombstone_reuse`;
      yield* sql`DROP TABLE y3_deleted_bots`;
      yield* sql`DROP TABLE y3_bot_skill_authorizations`;
      yield* sql`DROP TABLE y3_bot_create_receipts`;
      yield* sql`DROP TABLE y3_bot_job_launch_receipts`;
      yield* sql`DROP TABLE y3_bot_home_job_reports`;
      yield* sql`DROP TABLE y3_bot_chat_deletion_jobs`;
      yield* sql`ALTER TABLE y3_bot_owned_threads DROP COLUMN launch_bot_id`;
      yield* sql`ALTER TABLE y3_bot_owned_threads DROP COLUMN launch_command_id`;
      yield* sql`ALTER TABLE y3_bot_runs DROP COLUMN source`;
      yield* sql`ALTER TABLE y3_bot_automations DROP COLUMN needs_retarget`;
      yield* sql`DROP TABLE y3_bot_project_authorizations`;
      yield* sql`DROP TABLE y3_bot_deletion_jobs`;
      yield* sql`DROP TABLE y3_bot_owned_worktrees`;
      yield* sql`ALTER TABLE y3_bot_bots DROP COLUMN project_revocation_version`;
      yield* sql`ALTER TABLE y3_bot_memory_revisions DROP COLUMN scope_project_id`;
      yield* downgradeWorkerSchemaToV8;
      yield* sql`ALTER TABLE y3_bot_bots DROP COLUMN host_access_error`;
      yield* sql`ALTER TABLE y3_bot_bots DROP COLUMN host_access_revoking`;
      yield* sql`ALTER TABLE y3_bot_bots DROP COLUMN access_scope_epoch`;
      yield* sql`ALTER TABLE y3_bot_bots DROP COLUMN access_scope_granted_at`;
      yield* sql`ALTER TABLE y3_bot_bots DROP COLUMN access_scope_revoked_at`;
      yield* sql`ALTER TABLE y3_bot_bots DROP COLUMN access_scope`;
      yield* sql`UPDATE y3_bot_bots SET permission_ceiling = 'full-access' WHERE id = ${bot.id}`;
      yield* sql`DROP TABLE y3_bot_permission_epochs`;
      yield* sql`DROP TABLE y3_bot_codey_processes`;
      yield* sql`DROP TABLE y3_bot_home_wakeups`;
      yield* sql`DROP TABLE y3_bot_job_host_grants`;
      yield* sql`DROP TABLE y3_bot_job_control_receipts`;
      yield* sql`DROP TABLE y3_bot_message_response_authority`;
      yield* sql`ALTER TABLE y3_bot_runs DROP COLUMN originating_home_message_id`;
      yield* sql`ALTER TABLE y3_bot_runs DROP COLUMN home_cycle_index`;
      yield* sql`DROP INDEX y3_bot_chats_pending_job_drain`;
      yield* sql`ALTER TABLE y3_bot_chats DROP COLUMN job_control`;
      yield* sql`ALTER TABLE y3_bot_chats DROP COLUMN job_control_generation`;
      yield* sql`ALTER TABLE y3_bot_chats DROP COLUMN job_drain_pending`;
      yield* sql`ALTER TABLE y3_bot_chats DROP COLUMN latest_progress_text`;
      yield* sql`ALTER TABLE y3_bot_chats DROP COLUMN latest_progress_at`;
      yield* sql`DELETE FROM y3_bot_migrations WHERE version >= 5`;
      return { bot, removedThreadId, activeThreadId: home!.threadId };
    });
    const before = yield* simulateOldVersion.pipe(
      Effect.provide(harness(config).layer),
      Effect.scoped,
    );
    yield* Effect.gen(function* () {
      const bots = yield* getBots;
      const sql = yield* SqlClient.SqlClient;
      expect(yield* sql`SELECT version FROM y3_bot_migrations ORDER BY version`).toEqual(
        Array.from({ length: 24 }, (_, index) => ({ version: index + 1 })),
      );
      expect((yield* bots.get({ botId: before.bot.id })).bot).toEqual({
        ...before.bot,
        permissionCeiling: "full-access",
        accessScope: "workspace",
        accessScopeEpoch: 0,
      });
      expect(yield* sql`SELECT threadId, botId FROM y3_bot_deleted_threads`).toEqual([
        { threadId: before.removedThreadId, botId: null },
      ]);
      expect(yield* sql`SELECT projectId FROM y3_bot_deleted_backing_projects`).toEqual([]);
      const bridge = yield* BotBridge.BotExecutionBridge;
      const guard = (threadId: ThreadId) =>
        bridge.beforeThreadMutation({
          type: "thread.stop",
          threadId,
          commandId: CommandId.make("legacy-check"),
        });
      yield* expectCode(guard(before.removedThreadId), "deleted");
      yield* guard(before.activeThreadId);
      expect(yield* bots.listRolePresets()).toEqual([]);
      expect((yield* bots.getAvatarCapabilities()).imageGenConfig).toEqual({
        mode: "builtin_local",
      });
    }).pipe(Effect.provide(harness(config).layer), Effect.scoped);
  }).pipe(Effect.provide(node)),
);

it.effect(
  "generates, signs, applies and undoes avatars without accepting another Bot's assets",
  () =>
    Effect.gen(function* () {
      const config = yield* makeConfig;
      yield* Effect.gen(function* () {
        const bots = yield* getBots;
        const identity = yield* ServerEnvironment.ServerEnvironmentIdentity;
        const hostId = yield* identity.getEnvironmentId;
        const {
          bot,
          chats: [home],
        } = yield* bots.create(botInput(hostId));
        const { bot: other } = yield* bots.create(botInput(hostId, "Elsewhere"));
        const request = {
          source: "builtin_local",
          botId: bot.id,
          prompt: "A bright compass robot",
          motif: "robot",
        } as const;
        const client = yield* RpcTest.makeClient(Y3BotsRpcGroup);
        const proposal = yield* client[rpc.generateAvatarCandidates]({
          ...request,
          chatId: home!.id,
        });
        expect(proposal.chatId).toBe(home!.id);
        expect(proposal.sourceKind).toBe("builtin_local");
        expect(proposal.candidates).toHaveLength(2);
        const [candidate, alternate] = proposal.candidates;
        const resource = {
          _tag: "bot_avatar_candidate",
          botId: bot.id,
          assetId: candidate!.assetId,
          proposalId: proposal.proposalId,
        } as const;
        const signer = AssetSigner.layer;
        const preview = AssetAccess.issueAssetUrl({ resource }).pipe(Effect.provide(signer));
        const url = yield* preview;
        expect(url).toMatchObject({
          relativeUrl: expect.stringMatching(/^\/api\/assets\/[^/]+\/avatar\.png$/),
          imageDimensions: { width: 256, height: 256 },
        });
        expect(url.sourcePath).toBeUndefined();
        const [, , , token, name] = url.relativeUrl.split("/");
        const resolve = AssetAccess.resolveAsset(token!, name!).pipe(Effect.provide(signer));
        const image = yield* resolve;
        expect(image).toMatchObject({
          kind: "bytes",
          mimeType: "image/png",
          bytes: renderLocalAvatar(request, 0).bytes,
        });
        expect(candidate!.assetId).not.toBe(alternate!.assetId);
        expect(
          (yield* AssetAccess.issueAssetUrl({ resource: { ...resource, botId: other.id } }).pipe(
            Effect.provide(signer),
            Effect.result,
          ))._tag,
        ).toBe("Failure");
        const apply = {
          botId: bot.id,
          proposalId: proposal.proposalId,
          candidateId: candidate!.candidateId,
          expectedAuthVersion: bot.authVersion,
          expectedUpdatedAt: bot.updatedAt,
        };
        yield* expectCode(bots.applyAvatarProposal({ ...apply, botId: other.id }), "not_found");
        yield* expectCode(
          bots.applyAvatarProposal({ ...apply, expectedAuthVersion: 99 }),
          "conflict",
        );
        yield* expectCode(
          bots.applyAvatarProposal({ ...apply, expectedUpdatedAt: "2026-08-03T01:00:00.000Z" }),
          "conflict",
        );
        const replacement = yield* bots.applyAvatarProposal(apply);
        expect(replacement.avatar).toEqual({ kind: "image", assetId: candidate!.assetId });
        expect(yield* resolve).toBeNull();
        expect(
          yield* AssetAccess.issueAssetUrl({
            resource: { _tag: "bot_avatar", botId: bot.id, assetId: candidate!.assetId },
          }).pipe(Effect.provide(signer)),
        ).toHaveProperty("relativeUrl");
        const next = yield* bots.generateAvatarCandidates(request, avatarSession);
        const nextCandidate = next.candidates[0]!;
        yield* bots.applyAvatarProposal({
          ...apply,
          proposalId: next.proposalId,
          candidateId: nextCandidate.candidateId,
          expectedUpdatedAt: replacement.updatedAt,
        });
        const expires = yield* bots.generateAvatarCandidates(request, avatarSession);
        const discarded = yield* bots.generateAvatarCandidates(request, avatarSession);
        yield* bots.discardAvatarProposal({ botId: bot.id, proposalId: discarded.proposalId });
        const { assetId: presetAsset } = yield* bots.uploadAvatarImage({
          mimeType: "image/png",
          base64: renderLocalAvatar(request, 0).bytes.toString("base64"),
        });
        yield* bots.upsertRolePreset({
          name: "Saved image",
          description: "",
          avatar: { kind: "image", assetId: presetAsset },
        });
        yield* TestClock.adjust("61 minutes");
        const listing = yield* bots.listAvatarProposals({ botId: bot.id });
        expect(listing.undoableProposalId).toBe(next.proposalId);
        expect(
          listing.proposals.find((entry) => entry.proposalId === proposal.proposalId),
        ).toMatchObject({ status: "applied", chatId: home!.id });
        const applied = listing.proposals.find((entry) => entry.proposalId === next.proposalId);
        expect(applied).toHaveProperty("appliedAt");
        expect(
          listing.proposals.find((entry) => entry.proposalId === expires.proposalId)?.status,
        ).toBe("expired");
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const sql = yield* SqlClient.SqlClient;
        const directory = path.join(config.baseDir, "bots", "_assets");
        const filenames = [candidate!.assetId, nextCandidate.assetId, presetAsset]
          .map((id) => `${id}.png`)
          .sort();
        expect((yield* fs.readDirectory(directory)).toSorted()).toEqual(filenames);
        const rows = yield* sql<{
          filename: string;
        }>`SELECT filename FROM y3_bot_avatar_assets ORDER BY filename`;
        expect(rows.map(({ filename }) => filename)).toEqual(filenames);
        const reapedFilename = `${nextCandidate.assetId}.png`;
        const reapedPath = path.join(directory, reapedFilename);
        yield* fs.remove(reapedPath);
        yield* fs.makeDirectory(reapedPath);
        const restored = yield* bots.undoAvatarChange({
          botId: bot.id,
          proposalId: next.proposalId,
        });
        expect(restored.avatar).toEqual(replacement.avatar);
        const remaining = filenames.filter((name) => name !== reapedFilename);
        expect((yield* fs.stat(reapedPath)).type).toBe("Directory");
        expect(yield* sql`SELECT filename FROM y3_bot_avatar_assets ORDER BY filename`).toEqual(
          remaining.map((filename) => ({ filename })),
        );
        yield* fs.remove(reapedPath);
        yield* expectCode(
          bots.discardAvatarProposal({ botId: bot.id, proposalId: next.proposalId }),
          "conflict",
        );
        const afterUndo = yield* bots.listAvatarProposals({ botId: bot.id });
        expect(afterUndo.undoableProposalId).toBeNull();
        expect(afterUndo.proposals).toEqual(
          listing.proposals.map((entry) =>
            entry.proposalId === next.proposalId ? { ...entry, status: "undone" } : entry,
          ),
        );
        yield* expectCode(
          bots.undoAvatarChange({ botId: bot.id, proposalId: proposal.proposalId }),
          "conflict",
        );
        yield* sql`CREATE TRIGGER reject_candidate_proposal BEFORE INSERT ON y3_bot_avatar_proposals
          BEGIN SELECT RAISE(ABORT, 'fixture rejected avatar proposal'); END`;
        yield* expectCode(bots.generateAvatarCandidates(request, avatarSession), "internal");
        expect((yield* fs.readDirectory(directory)).toSorted()).toEqual(remaining);
        expect(yield* sql`SELECT filename FROM y3_bot_avatar_assets ORDER BY filename`).toEqual(
          remaining.map((filename) => ({ filename })),
        );
        yield* expectCode(
          bots.applyAvatarProposal({
            ...apply,
            proposalId: expires.proposalId,
            candidateId: expires.candidates[0]!.candidateId,
          }),
          "conflict",
        );
      }).pipe(Effect.provide(Layer.merge(harness(config).layer, assetDependencies)));
    }).pipe(Effect.provide(node)),
);

it.effect("preserves full Bot avatar history and undone timestamps after restart", () =>
  Effect.gen(function* () {
    const config = yield* makeConfig;
    const { botId, ids, applied, assetPath } = yield* Effect.gen(function* () {
      const bots = yield* getBots;
      const identity = yield* ServerEnvironment.ServerEnvironmentIdentity;
      const { bot } = yield* bots.create(botInput(yield* identity.getEnvironmentId));
      const proposal = yield* bots.generateAvatarCandidates(
        { botId: bot.id, source: "builtin_local", prompt: "A compass" },
        avatarSession,
      );
      yield* TestClock.adjust("1 minute");
      const [candidate] = proposal.candidates;
      yield* bots.applyAvatarProposal({
        botId: bot.id,
        proposalId: proposal.proposalId,
        candidateId: candidate!.candidateId,
        expectedAuthVersion: bot.authVersion,
        expectedUpdatedAt: bot.updatedAt,
      });
      const store = yield* BotProposalStore.make;
      const applied = yield* store.findAvatar(proposal.proposalId);
      expect(applied).toMatchObject({ status: "applied", appliedAt: expect.any(String) });
      const ids = [proposal.proposalId];
      for (let index = 1; index < 55; index++) {
        const proposalId = BotAvatarProposalId.make(`bot-history-${index}`);
        ids.push(proposalId);
        yield* store.putAvatar({ ...proposal, proposalId, status: "discarded", candidates: [] });
      }
      for (let index = 0; index < 55; index++) {
        yield* store.putAvatar({
          ...proposal,
          botId: null,
          proposalId: BotAvatarProposalId.make(`draft-history-${index}`),
          status: "discarded",
          candidates: [],
        });
      }
      ids.reverse();
      const listing = yield* bots.listAvatarProposals({ botId: bot.id });
      expect(listing.proposals.map(({ proposalId }) => proposalId)).toEqual(ids);
      expect(listing.undoableProposalId).toBe(proposal.proposalId);
      const drafts = yield* bots.listAvatarProposals({ botId: null });
      const global = yield* bots.listAvatarProposals({});
      expect(drafts.proposals).toHaveLength(50);
      expect(global.proposals).toEqual(drafts.proposals);

      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const assetPath = path.join(config.baseDir, "bots", "_assets", `${candidate!.assetId}.png`);
      expect(yield* fs.exists(assetPath)).toBe(true);
      yield* bots.undoAvatarChange({ botId: bot.id, proposalId: proposal.proposalId });
      expect(yield* fs.exists(assetPath)).toBe(false);
      return { botId: bot.id, ids, applied: applied!, assetPath };
    }).pipe(Effect.provide(harness(config).layer), Effect.scoped);

    yield* Effect.gen(function* () {
      const bots = yield* getBots;
      const fs = yield* FileSystem.FileSystem;
      const listing = yield* bots.listAvatarProposals({ botId });
      expect(listing.proposals.map(({ proposalId }) => proposalId)).toEqual(ids);
      expect(listing.proposals.at(-1)).toEqual({ ...applied, status: "undone" });
      expect(listing.undoableProposalId).toBeNull();
      expect(yield* fs.exists(assetPath)).toBe(false);
    }).pipe(Effect.provide(harness(config).layer), Effect.scoped);
  }).pipe(Effect.provide(node)),
);

it.effect("returns a sanitized RPC failure for malformed image API keys", () =>
  Effect.gen(function* () {
    const config = yield* makeConfig;
    yield* Effect.gen(function* () {
      const responses = yield* Queue.unbounded<RpcMessage.FromServerEncoded>();
      const receive = yield* Deferred.make<Parameters<RpcServer.Protocol["Service"]["run"]>[0]>();
      const protocol = yield* RpcServer.Protocol.make((write) =>
        Effect.gen(function* () {
          yield* Deferred.succeed(receive, write);
          const serialization = yield* RpcSerialization.RpcSerialization;
          return {
            disconnects: yield* Queue.unbounded<number>(),
            send: (_clientId, response) => Queue.offer(responses, response),
            end: () => Effect.void,
            clientIds: Effect.succeed(new Set([0])),
            initialMessage: Effect.succeedNone,
            supportsAck: true,
            supportsTransferables: false,
            supportsSpanPropagation: false,
            supportsNotifications: true,
            codecFor: serialization.codecFor,
          };
        }),
      ).pipe(Effect.provide(RpcSerialization.layerJson));
      yield* RpcServer.make(Y3BotsRpcGroup).pipe(
        Effect.provideService(RpcServer.Protocol, protocol),
        Effect.forkScoped,
      );
      const write = yield* Deferred.await(receive);
      const marker = "fixture-api-key-not-in-validation-error";
      const malformed = [marker.repeat(200), `${marker}\n`, { key: marker }];
      for (const [index, apiKey] of malformed.entries()) {
        yield* write(0, {
          _tag: "Request",
          id: String(index + 1),
          tag: rpc.saveImageGenConfig,
          headers: [],
          payload: {
            mode: "custom_api",
            apiKeyAction: "replace",
            apiKey,
            customApi: {
              protocol: "openai_compatible",
              baseUrl: "https://example.test",
              model: "fixture",
            },
          },
        });
        const response = yield* Queue.take(responses);
        expect(response).toMatchObject({
          _tag: "Exit",
          exit: {
            _tag: "Failure",
            cause: [{ _tag: "Fail", error: { _tag: "Y3BotsError", code: "invalid_input" } }],
          },
        });
        expect(JSON.stringify(response)).not.toContain(marker);
      }
    }).pipe(Effect.provide(harness(config).layer));
  }).pipe(Effect.provide(node)),
);

it.live(
  "uses only the configured Images API and keeps its key out of Bot records and RPC results",
  () =>
    Effect.gen(function* () {
      const config = yield* makeConfig;
      const { default: sharp } = yield* Effect.promise(() => import("sharp"));
      const input = renderLocalAvatar({ prompt: "Fixture" }, 0).bytes;
      const jpeg = yield* Effect.promise(() =>
        sharp(input)
          .withMetadata({ exif: { IFD0: { Artist: "private avatar fixture" } } })
          .jpeg()
          .toBuffer(),
      );
      const webp = yield* Effect.promise(() => sharp(input).webp().toBuffer());
      const fixture = [jpeg.toString("base64"), webp.toString("base64")];
      const calls: Array<{
        path: string | undefined;
        authorization: string | undefined;
        n: number;
      }> = [];
      const server = yield* Effect.acquireRelease(
        Effect.promise(
          () =>
            new Promise<NodeHttp.Server>((resolve, reject) => {
              const listener = NodeHttp.createServer((request, response) => {
                const chunks: Uint8Array[] = [];
                request.on("data", (chunk: Buffer) => chunks.push(chunk));
                request.once("end", () => {
                  const { n } = JSON.parse(Buffer.concat(chunks).toString()) as { n: number };
                  calls.push({
                    path: request.url,
                    authorization: request.headers.authorization,
                    n,
                  });
                  if (request.url === "/broken/images/generations") {
                    response.writeHead(302, { location: "/v1/images/generations" }).end();
                    return;
                  }
                  response.writeHead(200, { "content-type": "application/json" });
                  response.end(
                    JSON.stringify({
                      data: Array.from({ length: n }, (_, index) => ({ b64_json: fixture[index] })),
                    }),
                  );
                });
              });
              listener.once("error", reject);
              listener.listen(0, "127.0.0.1", () => resolve(listener));
            }),
        ),
        (listener) =>
          Effect.promise(() => new Promise<void>((resolve) => listener.close(() => resolve()))),
      );
      const address = server.address();
      if (address === null || typeof address === "string")
        throw new Error("Fixture needs a TCP address");
      const baseUrl = `http://127.0.0.1:${address.port}`;
      const apiKey = "fixture-api-key-never-on-wire";
      const api = {
        mode: "custom_api",
        customApi: {
          protocol: "openai_compatible",
          baseUrl: `${baseUrl}/v1`,
          model: "avatar-fixture",
        },
      } as const;
      yield* Effect.gen(function* () {
        const bots = yield* getBots;
        const sql = yield* SqlClient.SqlClient;
        const secrets = yield* ServerSecretStore.ServerSecretStore;
        const view = yield* bots.saveImageGenConfig({ ...api, apiKeyAction: "replace", apiKey });
        expect(view.customApi?.hasApiKey).toBe(true);
        expect(view.customApi).not.toHaveProperty("apiKey");
        expect((yield* bots.getAvatarCapabilities()).imageGenConfig).toEqual(view);
        const [row] = yield* sql<{ record: string; version: string }>`SELECT record,
          json_extract(record, '$.secretVersion') AS version FROM y3_bot_image_gen_config`;
        expect(row?.record).not.toContain(apiKey);
        const secretName = `y3-bot-image-api-key-${row?.version}`;
        const secret = yield* secrets.get(secretName);
        expect(Option.map(secret, (bytes) => Buffer.from(bytes).toString("utf8"))).toEqual(
          Option.some(expect.stringContaining(apiKey)),
        );
        yield* expectCode(
          bots.saveImageGenConfig({
            ...api,
            customApi: { ...api.customApi, baseUrl: "http://127.0.0.1:1/v1" },
            apiKeyAction: "keep",
          }),
          "invalid_input",
        );
        yield* sql`CREATE TRIGGER reject_image_config_update BEFORE UPDATE ON y3_bot_image_gen_config
          BEGIN SELECT RAISE(ABORT, 'fixture rejected config update'); END`;
        yield* expectCode(
          bots.saveImageGenConfig({
            ...api,
            apiKeyAction: "replace",
            apiKey: "fixture-replacement-key",
          }),
          "internal",
        );
        yield* expectCode(bots.saveImageGenConfig({ ...api, apiKeyAction: "clear" }), "internal");
        expect(yield* secrets.get(secretName)).toEqual(secret);
        yield* sql`DROP TRIGGER reject_image_config_update`;
        yield* bots.testImageGenConfig({}, avatarSession);
        const images = yield* bots.generateAvatarCandidates(
          {
            source: "custom_api",
            prompt: "A compass",
          },
          avatarSession,
        );
        expect(images).toMatchObject({
          sourceKind: "custom_api",
          status: "pending",
          candidates: [expect.anything(), expect.anything()],
        });
        const uploads = [
          { mimeType: "image/jpeg", base64: fixture[0]! },
          { mimeType: "image/webp", base64: fixture[1]! },
          { mimeType: "image/png", base64: input.toString("base64") },
        ] as const;
        for (const upload of uploads) {
          const { assetId } = yield* bots.uploadAvatarImage(upload);
          const { relativeUrl } = yield* AssetAccess.issueAssetUrl({
            resource: { _tag: "bot_avatar", botId: null, assetId },
          }).pipe(Effect.provide(AssetSigner.layer));
          const [, , , token, name] = relativeUrl.split("/");
          const clean = yield* AssetAccess.resolveAsset(token!, name!).pipe(
            Effect.provide(AssetSigner.layer),
          );
          if (clean?.kind !== "bytes") throw new Error("Expected decoded avatar bytes");
          const metadata = yield* Effect.promise(() => sharp(clean.bytes).metadata());
          expect(clean.mimeType).toBe("image/png");
          expect(metadata).toMatchObject({ format: "png", width: 256, height: 256 });
          expect(metadata.exif).toBeUndefined();
        }
        yield* expectCode(
          bots.uploadAvatarImage({ mimeType: "image/png", base64: fixture[0]! }),
          "invalid_input",
        );
        yield* bots.saveImageGenConfig({
          ...api,
          customApi: { ...api.customApi, baseUrl: `${baseUrl}/broken` },
          apiKeyAction: "keep",
        });
        yield* expectCode(
          bots.generateAvatarCandidates(
            { source: "custom_api", prompt: "A compass" },
            avatarSession,
          ),
          "unavailable",
        );
        expect(yield* bots.listAvatarProposals({ botId: null })).toEqual({
          proposals: [images],
          undoableProposalId: null,
        });
        expect(calls).toEqual([
          { path: "/v1/images/generations", authorization: `Bearer ${apiKey}`, n: 1 },
          { path: "/v1/images/generations", authorization: `Bearer ${apiKey}`, n: 2 },
          { path: "/broken/images/generations", authorization: `Bearer ${apiKey}`, n: 2 },
        ]);
        expect(
          (yield* bots.saveImageGenConfig({ ...api, apiKeyAction: "clear" })).customApi?.hasApiKey,
        ).toBe(false);
        expect(yield* secrets.get(secretName)).toEqual(Option.none());
      }).pipe(
        Effect.provide(
          Layer.merge(harness(config).layer, assetDependencies).pipe(
            Layer.provide(
              ConfigProvider.layer(
                ConfigProvider.fromUnknown({ Y3CODE_BOT_IMAGE_ALLOWED_HOSTS: "127.0.0.1" }),
              ),
            ),
          ),
        ),
      );
    }).pipe(Effect.provide(node)),
);

it.effect("advertises only live harness models with a verified image hook", () =>
  Effect.gen(function* () {
    const config = yield* makeConfig;
    const verified = { ...models[0], label: "Verified image hook", mode: "standalone" } as const;
    const counts: number[] = [];
    const hooks = VerifiedAvatarHarnesses.of([
      {
        ...verified,
        generate: async ({ prompt, count }) => {
          counts.push(count);
          return Array.from(
            { length: count },
            (_, index) => renderLocalAvatar({ prompt }, index).bytes,
          );
        },
      },
      { ...verified, model: "not-in-live-catalog", generate: async () => [] },
    ]);
    yield* Effect.gen(function* () {
      const bots = yield* getBots;
      expect((yield* bots.getAvatarCapabilities()).harnesses).toEqual([verified]);
      yield* expectCode(
        bots.generateAvatarCandidates({ source: "harness", prompt: "Emblem" }, avatarSession),
        "unavailable",
      );
      yield* bots.saveImageGenConfig({
        mode: "harness",
        harnessSelection: models[0],
        apiKeyAction: "keep",
      });
      yield* bots.testImageGenConfig({}, avatarSession);
      for (const expected of [
        { expectedHarnessId: models[1].providerInstanceId },
        { expectedModel: "previous-model" },
      ]) {
        expect(
          yield* Effect.flip(
            bots.generateAvatarCandidates(
              { source: "harness", prompt: "Emblem", ...expected },
              avatarSession,
            ),
          ),
        ).toMatchObject({
          avatarGenerationReason: "harness_unavailable",
          detail: expect.stringContaining("saved avatar harness or model changed"),
        });
      }
      expect(counts).toEqual([1]);
      const proposal = yield* bots.generateAvatarCandidates(
        {
          source: "harness",
          prompt: "Emblem",
          expectedHarnessId: models[0].providerInstanceId,
          expectedModel: models[0].model,
        },
        avatarSession,
      );
      expect(proposal).toMatchObject({
        sourceKind: "harness",
        sourceLabel: verified.label,
        candidates: [expect.anything(), expect.anything()],
      });
      expect(counts).toEqual([1, 2]);
    }).pipe(
      Effect.provide(
        harness(config).layer.pipe(Layer.provide(Layer.succeed(VerifiedAvatarHarnesses, hooks))),
      ),
    );
  }).pipe(Effect.provide(node)),
);

it.effect(
  "does not persist or fall back on partial, cancelled, timed-out or pre-commit avatar generation",
  () =>
    Effect.gen(function* () {
      const config = yield* makeConfig;
      const staged = yield* Deferred.make<void>();
      const commitGate = yield* Deferred.make<void>();
      let remainingIds = 0;
      const runtime = harness(config, {
        beforeAvatarUuid: Effect.suspend(() =>
          --remainingIds === 0
            ? Deferred.succeed(staged, undefined).pipe(Effect.andThen(Deferred.await(commitGate)))
            : Effect.void,
        ),
      });
      const requests = yield* Queue.unbounded<{ prompt: string; signal: AbortSignal }>();
      const selected = yield* Queue.unbounded<(typeof models)[0]>();
      let blockSelection = false;
      let lists = 0;
      const hook: AvatarHarness = {
        ...models[0],
        label: "Fixture",
        mode: "standalone",
        generate: async ({ prompt, signal }) => {
          if (prompt === "partial") return [renderLocalAvatar({ prompt }, 0).bytes];
          if (prompt === "commit")
            return [0, 1].map((index) => renderLocalAvatar({ prompt }, index).bytes);
          const stopped = new Promise<never>((_resolve, reject) => {
            if (signal.aborted) reject(new Error("aborted"));
            else
              signal.addEventListener("abort", () => reject(new Error("aborted")), {
                once: true,
              });
          });
          Queue.offerUnsafe(requests, { prompt, signal });
          return stopped;
        },
      };
      const hooks = VerifiedAvatarHarnesses.of({
        list: Effect.sync(() => {
          lists++;
          return [hook];
        }),
        select: (selection) =>
          Effect.gen(function* () {
            expect(selection).toEqual(models[0]);
            if (blockSelection) {
              yield* Queue.offer(selected, models[0]);
              return yield* Effect.never;
            }
            return hook;
          }),
      });
      yield* Effect.gen(function* () {
        const bots = yield* getBots;
        const sql = yield* SqlClient.SqlClient;
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        yield* bots.saveImageGenConfig({
          mode: "harness",
          harnessSelection: models[0],
          apiKeyAction: "keep",
        });
        const requestId = BotClientRequestId.make("avatar-request");
        const otherSession = AuthSessionId.make("other-avatar-session");
        const generate = (prompt: string, sessionId = avatarSession) =>
          Effect.flip(
            bots.generateAvatarCandidates({ requestId, prompt, source: "harness" }, sessionId),
          );
        expect(yield* generate("partial")).toMatchObject({
          avatarGenerationReason: "generation_failed",
        });

        const running = yield* generate("cancel").pipe(Effect.forkScoped);
        const cancelRequest = yield* Queue.take(requests);
        expect(cancelRequest.prompt).toBe("cancel");
        const other = yield* generate("other", otherSession).pipe(Effect.forkScoped);
        const otherRequest = yield* Queue.take(requests);
        expect(otherRequest.prompt).toBe("other");
        yield* bots.cancelAvatarGeneration({ requestId }, avatarSession);
        expect(yield* Fiber.join(running)).toMatchObject({ avatarGenerationReason: "cancelled" });
        expect(cancelRequest.signal.aborted).toBe(true);
        expect(otherRequest.signal.aborted).toBe(false);
        yield* bots.cancelAvatarGeneration({ requestId }, otherSession);
        expect(yield* Fiber.join(other)).toMatchObject({ avatarGenerationReason: "cancelled" });

        const client = yield* RpcTest.makeClient(Y3BotsRpcGroup);
        const testConnection = () => Effect.flip(client[rpc.testImageGenConfig]({ requestId }));
        const settingsTest = yield* testConnection().pipe(Effect.forkScoped);
        const settingsRequest = yield* Queue.take(requests);
        expect(yield* generate("duplicate")).toMatchObject({ code: "conflict" });
        yield* bots.cancelAvatarGeneration({ requestId }, otherSession);
        expect(settingsRequest.signal.aborted).toBe(false);
        yield* client[rpc.cancelAvatarGeneration]({ requestId });
        expect(yield* Fiber.join(settingsTest)).toMatchObject({
          avatarGenerationReason: "cancelled",
        });
        expect(settingsRequest.signal.aborted).toBe(true);

        const settingsTimeout = yield* testConnection().pipe(Effect.forkScoped);
        const settingsTimeoutRequest = yield* Queue.take(requests);
        yield* TestClock.adjust("90 seconds");
        expect(yield* Fiber.join(settingsTimeout)).toMatchObject({
          avatarGenerationReason: "timeout",
        });
        expect(settingsTimeoutRequest.signal.aborted).toBe(true);

        const timeout = yield* generate("timeout").pipe(Effect.forkScoped);
        const timeoutRequest = yield* Queue.take(requests);
        expect(timeoutRequest.prompt).toBe("timeout");
        yield* TestClock.adjust("90 seconds");
        expect(yield* Fiber.join(timeout)).toMatchObject({ avatarGenerationReason: "timeout" });
        expect(timeoutRequest.signal.aborted).toBe(true);

        const previousLists = lists;
        blockSelection = true;
        const resolving = yield* generate("not started").pipe(Effect.forkScoped);
        yield* Queue.take(selected);
        yield* bots.cancelAvatarGeneration({ requestId }, avatarSession);
        expect(yield* Fiber.join(resolving)).toMatchObject({ avatarGenerationReason: "cancelled" });
        const probing = yield* generate("not started").pipe(Effect.forkScoped);
        yield* Queue.take(selected);
        yield* TestClock.adjust("90 seconds");
        expect(yield* Fiber.join(probing)).toMatchObject({ avatarGenerationReason: "timeout" });
        expect(lists).toBe(previousLists);
        blockSelection = false;

        // Two asset/candidate pairs are staged before the proposal ID is assigned.
        remainingIds = 5;
        const completing = yield* generate("commit").pipe(Effect.forkScoped);
        yield* Deferred.await(staged);
        const directory = path.join(config.baseDir, "bots", "_assets");
        yield* Effect.gen(function* () {
          expect(yield* fs.readDirectory(directory)).toHaveLength(2);
          yield* bots.cancelAvatarGeneration({ requestId }, avatarSession);
        }).pipe(Effect.ensuring(Deferred.succeed(commitGate, undefined)));
        expect(yield* Fiber.join(completing)).toMatchObject({
          avatarGenerationReason: "cancelled",
        });
        expect(yield* fs.readDirectory(directory)).toEqual([]);
        expect(yield* sql`SELECT asset_id FROM y3_bot_avatar_assets`).toEqual([]);
        expect(yield* sql`SELECT id FROM y3_bot_avatar_proposals`).toEqual([]);
      }).pipe(
        Effect.provide(
          runtime.layer.pipe(Layer.provide(Layer.succeed(VerifiedAvatarHarnesses, hooks))),
        ),
      );
    }).pipe(Effect.provide(node)),
);

it.effect.each([
  { caller: "web", state: "archived" },
  { caller: "mcp", state: "archived" },
  { caller: "web", state: "deleted" },
] as const)(
  "rejects $caller avatar generation if the owning chat or thread is $state before commit",
  ({ caller, state }) =>
    Effect.gen(function* () {
      const config = yield* makeConfig;
      const started = yield* Deferred.make<void>();
      const resume = Promise.withResolvers<void>();
      let calls = 0;
      const hook: AvatarHarness = {
        ...models[0],
        label: "Fixture",
        mode: "standalone",
        generate: async ({ prompt, count }) => {
          calls++;
          if (prompt === "Pause during generation") {
            Deferred.doneUnsafe(started, Effect.void);
            await resume.promise;
          }
          return Array.from(
            { length: count },
            (_, index) => renderLocalAvatar({ prompt }, index).bytes,
          );
        },
      };
      const hooks = VerifiedAvatarHarnesses.of({
        list: Effect.succeed([hook]),
        select: () => Effect.succeed(hook),
      });
      const turns: McpToolkitSupport.ScriptedStartedTurn[] = [];
      const runtime = harness(config, { adapters: [scripted(0, config.baseDir, turns)] });
      yield* Effect.gen(function* () {
        const bots = yield* getBots;
        const identity = yield* ServerEnvironment.ServerEnvironmentIdentity;
        const threads = yield* ThreadManagementService.ThreadManagementService;
        const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
        const sql = yield* SqlClient.SqlClient;
        const client = yield* RpcTest.makeClient(Y3BotsRpcGroup);
        const hostId = yield* identity.getEnvironmentId;
        const { bot } = yield* bots.create(botInput(hostId));
        const { bot: other } = yield* bots.create(botInput(hostId, "Elsewhere"));
        const chat = yield* bots.createChat({ botId: bot.id, title: "Generating" });
        const scope = { botId: bot.id, chatId: chat.id };
        yield* bots.saveImageGenConfig({
          mode: "harness",
          harnessSelection: models[0],
          apiKeyAction: "keep",
        });
        const request = {
          ...scope,
          source: "harness",
          prompt: "Pause during generation",
        } as const;
        if (caller === "web") {
          yield* expectCode(
            client[rpc.generateAvatarCandidates]({
              ...request,
              botId: other.id,
              prompt: "Wrong Bot",
            }),
            "not_found",
          );
          yield* expectCode(
            client[rpc.generateAvatarCandidates]({
              chatId: chat.id,
              source: "harness",
              prompt: "No Bot",
            }),
            "invalid_input",
          );
          expect(calls).toBe(0);
        } else {
          yield* threads.dispatch(nativeMessage(chat.threadId, "avatar-archive-race"));
          yield* worker.drain();
        }
        const generate =
          caller === "web"
            ? client[rpc.generateAvatarCandidates](request)
            : bots.generateAvatarFromChat(chat.threadId, { prompt: request.prompt });
        const running = yield* expectCode(
          generate,
          caller === "web" ? "conflict" : "forbidden",
        ).pipe(Effect.forkScoped);
        yield* Deferred.await(started);
        yield* Effect.gen(function* () {
          if (state === "archived") {
            const started = turns[0];
            if (started !== undefined) {
              const eventSink = yield* EventSink.EventSinkV2;
              const sequence = yield* eventSink.latestSequence({ threadId: chat.threadId });
              yield* finishTurn(started, "Done");
              yield* waitFor(
                chat.threadId,
                sequence,
                (event) => event.type === "run.updated" && event.payload.status === "completed",
              );
              yield* worker.drain();
            }
            yield* bots.archiveChat(scope);
          } else {
            const projects = yield* ProjectService.ProjectService;
            const { projectId } = (yield* threads.getThreadShell(chat.threadId))!;
            yield* projects.delete({
              projectId,
              commandId: CommandId.make("delete-avatar-chat-project"),
              force: true,
            });
            expect(yield* threads.getThreadShell(chat.threadId)).toBeNull();
            expect((yield* bots.get({ botId: bot.id })).chats).toContainEqual(
              expect.objectContaining({ id: chat.id, status: "active" }),
            );
          }
        }).pipe(Effect.ensuring(Effect.sync(resume.resolve)));
        yield* Fiber.join(running);
        if (caller === "web") {
          yield* expectCode(
            client[rpc.generateAvatarCandidates]({ ...request, prompt: "Retry after removal" }),
            "conflict",
          );
        }
        expect(calls).toBe(1);
        expect(yield* bots.listAvatarProposals({ botId: bot.id })).toEqual({
          proposals: [],
          undoableProposalId: null,
        });
        expect(yield* sql`SELECT asset_id FROM y3_bot_avatar_assets`).toEqual([]);
      }).pipe(
        Effect.provide(
          runtime.layer.pipe(Layer.provide(Layer.succeed(VerifiedAvatarHarnesses, hooks))),
        ),
      );
    }).pipe(Effect.provide(node)),
);

it.effect(
  "makes in-chat drafts proposal-only until scope and elevated permission are confirmed",
  () =>
    Effect.gen(function* () {
      const config = yield* makeConfig;
      const turns: McpToolkitSupport.ScriptedStartedTurn[] = [];
      const runtime = harness(config, {
        adapters: [scripted(0, config.baseDir, turns)],
        settings: { mcpServers: { connector: fixtureMcpStdio } },
      });
      yield* Effect.gen(function* () {
        const bots = yield* getBots;
        const identity = yield* ServerEnvironment.ServerEnvironmentIdentity;
        const threads = yield* ThreadManagementService.ThreadManagementService;
        const launch = yield* ThreadLaunchService.ThreadLaunchService;
        const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
        const project = yield* initGitProject();
        const hostId = yield* identity.getEnvironmentId;
        const {
          bot,
          chats: [home],
        } = yield* bots.create({
          ...botInput(hostId),
          enabledMcpServers: [
            "connector",
            "t3-code/y3_bot_generate_avatar",
            "t3-code/y3_bot_propose_create",
          ],
        });
        const avatarRequest = { prompt: "An octopus-shaped compass" };
        yield* expectCode(bots.generateAvatarFromChat(home!.threadId, avatarRequest), "forbidden");
        yield* threads.dispatch(nativeMessage(home!.threadId, "avatar-owner"));
        yield* worker.drain();
        const server = yield* McpServer.McpServer;
        const clientInfo = { name: "bots-fixture", version: "1.0.0" };
        const client = McpSchema.McpServerClient.of({
          clientId: 1,
          protocolVersion: "2025-06-18",
          clientCapabilities: {},
          clientInfo,
          initializePayload: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo },
          getClient: Effect.die("not needed"),
        });
        const invoke = (threadId: ThreadId, name: string, args: Record<string, unknown>) =>
          server.callTool({ name, arguments: args }).pipe(
            Effect.provideService(McpSchema.McpServerClient, client),
            Effect.provideService(McpInvocationContext.McpInvocationContext, {
              environmentId: hostId,
              requestNamespace: "bot-proposal-test",
              thread: {
                threadId,
                providerSessionId: "fixture",
                providerInstanceId: models[0].providerInstanceId,
              },
              client: undefined,
              capabilities: new Set(["orchestration"] as const),
              issuedAt: 1,
            }),
          );
        expect((yield* callFixtureBotStdio(home!.threadId, "connector")).calls).toBe(1);
        const generated = yield* invoke(home!.threadId, "y3_bot_generate_avatar", avatarRequest);
        const avatar = yield* decodeAvatarProposal(generated.structuredContent);
        expect(avatar.sourceKind).toBe("builtin_local");
        expect(avatar.status).toBe("pending");
        expect(avatar.chatId).toBe(home!.id);
        expect((yield* bots.listAvatarProposals({ botId: bot.id })).proposals).toEqual([avatar]);
        expect((yield* bots.get({ botId: bot.id })).bot.avatar).toEqual(bot.avatar);
        const roleFields = {
          name: "发布巡检",
          description: "Tracks sources",
          avatar: { kind: "monogram", text: "R", color: "indigo" },
          soul: "Keep a clear audit trail",
          permissionCeiling: "approval-required",
        } as const;
        const role = yield* bots.upsertRolePreset(roleFields);
        const copy = yield* bots.duplicateRolePreset({ id: role.id });
        expect(copy.name).toBe("发布巡检 (copy)");
        expect(copy.id).not.toBe(role.id);
        const ordinary = ThreadId.make("ordinary-avatar-proposal");
        yield* launch.launch({
          commandId: CommandId.make("ordinary-avatar-proposal"),
          threadId: ordinary,
          projectId: project.id,
          title: "New Bot",
          modelSelection: BotBridge.toModelSelection(models[0]),
          runtimeMode: "approval-required",
          interactionMode: "default",
          workspaceStrategy: { type: "root" },
          createdBy: "user",
          creationSource: "web",
        });
        yield* threads.dispatch(nativeMessage(ordinary, "ordinary-proposal"));
        yield* worker.drain();
        yield* expectCode(bots.generateAvatarFromChat(ordinary, avatarRequest), "forbidden");
        const proposed = yield* invoke(ordinary, "y3_bot_propose_create", {
          name: "Draft Bot",
          rolePresetName: " 发布巡检 ",
          workspaceMode: "isolated",
          permissionCeiling: "read-only",
          avatarPrompt: "An owl badge",
        });
        const [draft] = yield* bots.listCreateProposals({ sourceThreadId: ordinary });
        if (!draft) throw new Error("The tool didn't persist a creation draft");
        expect(proposed.structuredContent).toMatchObject({
          proposalId: draft.proposalId,
          name: draft.name,
        });
        expect(draft).toMatchObject({
          rolePresetName: role.name,
          role: role.description,
          soul: role.soul,
          status: "pending",
          permissionCeiling: "read-only",
          requiresElevatedConfirmation: false,
          avatar: { kind: "image" },
          avatarCandidates: [expect.anything(), expect.anything()],
        });
        expect(yield* bots.listCreateProposals({ sourceThreadId: home!.threadId })).toEqual([]);
        const ownDraft = yield* invoke(home!.threadId, "y3_bot_propose_create", {
          name: "Draft from Bot",
        });
        expect(ownDraft.structuredContent).toMatchObject({ name: "Draft from Bot" });
        expect((yield* bots.list()).bots).toHaveLength(1);
        yield* bots.update({
          botId: bot.id,
          enabledMcpServers: ["connector", "t3-code/y3_bot_generate_avatar"],
        });
        const blockedDraft = yield* invoke(home!.threadId, "y3_bot_propose_create", {
          name: "Unapproved draft",
        }).pipe(Effect.flip);
        expect(blockedDraft.message).toContain("Bot policy does not allow");
        expect(
          (yield* bots.listCreateProposals({ sourceThreadId: home!.threadId })).map(
            ({ name }) => name,
          ),
        ).toEqual(["Draft from Bot"]);
        const duplicate = yield* bots.duplicateRolePreset({ id: role.id, name: role.name });
        const ambiguous = yield* invoke(ordinary, "y3_bot_propose_create", {
          name: "Ambiguous draft",
          rolePresetName: "发布巡检",
          workspaceMode: "isolated",
        });
        expect(ambiguous.isError).toBe(true);
        expect(JSON.stringify(ambiguous.content)).toContain(role.id);
        expect(JSON.stringify(ambiguous.content)).toContain(duplicate.id);
        expect(yield* bots.listCreateProposals({ sourceThreadId: ordinary })).toEqual([draft]);
        yield* bots.deleteRolePreset({ id: duplicate.id });
        const alternate = draft.avatarCandidates?.[1];
        if (!alternate) throw new Error("Expected an alternate avatar candidate");
        const edited = {
          proposalId: draft.proposalId,
          name: "Edited Bot",
          role: "Release checks",
          avatarCandidateId: alternate.candidateId,
          workspaceMode: "project",
          projectId: project.id,
          permissionCeiling: "approval-required",
          soul: "Use the release checklist",
        } as const;
        const botClient = yield* RpcTest.makeClient(Y3BotsRpcGroup);
        yield* expectCode(botClient[rpc.confirmCreateProposal](edited), "forbidden");
        const confirm = botClient[rpc.confirmCreateProposal]({
          ...edited,
          confirmElevatedPermissions: true,
        });
        const results = yield* Effect.all([Effect.result(confirm), Effect.result(confirm)], {
          concurrency: 2,
        });
        const [success] = results.flatMap((result) =>
          result._tag === "Success" ? [result.success] : [],
        );
        expect(results).toContainEqual(
          expect.objectContaining({
            _tag: "Failure",
            failure: expect.objectContaining({ code: "conflict" }),
          }),
        );
        if (!success) throw new Error("Expected one successful confirmation");
        const newBot = success;
        const avatarOverride = { kind: "image", assetId: alternate.assetId };
        expect(newBot.bot).toMatchObject({
          avatar: avatarOverride,
          name: edited.name,
          role: edited.role,
          workspaceMode: edited.workspaceMode,
          projectId: edited.projectId,
          permissionCeiling: edited.permissionCeiling,
          status: "active",
        });
        const [confirmed] = yield* bots.listCreateProposals({ sourceThreadId: ordinary });
        expect(confirmed).toMatchObject({
          ...edited,
          status: "confirmed",
          createdBotId: newBot.bot.id,
          avatar: avatarOverride,
        });
        expect((yield* bots.list()).bots).toHaveLength(2);
        yield* bots.upsertRolePreset({ ...roleFields, id: role.id, name: "Renamed" });
        yield* bots.deleteRolePreset({ id: role.id });
        expect((yield* bots.listRolePresets()).map(({ id }) => id)).toEqual([copy.id]);
        expect((yield* bots.get({ botId: newBot.bot.id })).bot).toEqual(newBot.bot);
      }).pipe(
        Effect.provide(
          McpHttpServer.layerBotToolkit.pipe(
            Layer.provideMerge(McpHttpServer.layerInProcessMcpServer),
            Layer.provide(ToolFailures.layer),
            Layer.provideMerge(runtime.layer),
          ),
        ),
      );
    }).pipe(Effect.provide(node)),
);

const coordinatorTool = (
  server: McpServer.McpServer["Service"],
  hostId: BotRecord["hostEnvironmentId"],
  caller: McpInvocationContext.McpThreadCaller,
) => {
  const clientInfo = { name: "coordinator-fixture", version: "1.0.0" };
  const client = McpSchema.McpServerClient.of({
    clientId: 1,
    protocolVersion: "2025-06-18",
    clientCapabilities: {},
    clientInfo,
    initializePayload: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo },
    getClient: Effect.die("not needed"),
  });
  return (name: string, args: Record<string, unknown> = {}) =>
    server.callTool({ name, arguments: args }).pipe(
      Effect.provideService(McpSchema.McpServerClient, client),
      Effect.provideService(McpInvocationContext.McpInvocationContext, {
        environmentId: hostId,
        requestNamespace: "coordinator-test",
        thread: caller,
        client: undefined,
        capabilities: new Set(["orchestration"] as const),
        issuedAt: 1,
      }),
    );
};

const expectCoordinatorRefusal = (result: McpSchema.CallToolResult, reason: string) => {
  expect(result).toMatchObject({
    isError: false,
    structuredContent: { ok: false, error: true, reason },
  });
};

const unrestrictedThreadRead = Toolkit.make(
  Tool.make("t3_thread_read", {
    parameters: Schema.Struct({ threadId: ThreadId }),
    success: Schema.Struct({ forwarded: Schema.Boolean }),
  }),
);
const threadReadTestRegistration = McpHttpServer.toolkitRegistration(
  unrestrictedThreadRead,
  McpToolAccess.toLayer(unrestrictedThreadRead, {
    t3_thread_read: McpToolAccess.reads(() => Effect.succeed({ forwarded: true })),
  }),
);
const withCoordinatorTools = (runtime: ReturnType<typeof harness>) =>
  Layer.merge(McpHttpServer.layerBotToolkit, threadReadTestRegistration).pipe(
    Layer.provideMerge(McpHttpServer.layerInProcessMcpServer),
    Layer.provide(ToolFailures.layer),
    Layer.provideMerge(runtime.layer),
  );

it.effect.each(["read-only", "approval-required"] as const)(
  "bounds both coordinator Job tools by the live Home turn and gates human approval (%s Home)",
  (homeCeiling) =>
    Effect.gen(function* () {
      const config = yield* makeConfig;
      const turns: McpToolkitSupport.ScriptedStartedTurn[] = [];
      const responses: ProviderAdapter.ProviderAdapterRuntimeRequestResponseInput[] = [];
      const base = scripted(0, config.baseDir, turns);
      const runtime = harness(config, {
        settings: { defaultRuntimeMode: "full-access" },
        adapters: [
          {
            ...base,
            openSession: (input: ProviderAdapter.ProviderAdapterOpenSessionInput) =>
              base.openSession(input).pipe(
                Effect.map((session) => ({
                  ...session,
                  respondToRuntimeRequest: (
                    response: ProviderAdapter.ProviderAdapterRuntimeRequestResponseInput,
                  ) =>
                    Effect.sync(() => {
                      responses.push(response);
                    }),
                })),
              ),
          },
        ],
      });
      yield* Effect.gen(function* () {
        const bots = yield* getBots;
        const identity = yield* ServerEnvironment.ServerEnvironmentIdentity;
        const threads = yield* ThreadManagementService.ThreadManagementService;
        const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
        const mcpSessions = yield* McpProviderSessions.McpProviderSessions;
        const server = yield* McpServer.McpServer;
        const hostId = yield* identity.getEnvironmentId;
        const project = yield* initGitProject("coordinator-live-mode");
        const {
          bot,
          chats: [home],
        } = yield* bots.create({
          ...botInput(hostId),
          permissionCeiling: "full-access",
          authorizedProjectIds: [project.id],
        });
        const job = yield* bots.createChat({
          botId: bot.id,
          projectId: project.id,
          title: "Existing full-access Job",
          permissionCeiling: "full-access",
        });
        yield* bots.migrateChatRuntime({
          botId: bot.id,
          chatId: home!.id,
          permissionCeiling: homeCeiling,
        });
        yield* threads.dispatch(nativeMessage(home!.threadId, "home-live-mode"));
        yield* worker.drain();
        const credential = yield* mcpSessions.read(home!.threadId);
        const invoke = coordinatorTool(server, hostId, {
          threadId: home!.threadId,
          providerSessionId: credential!.providerSessionId,
          providerInstanceId: models[0].providerInstanceId,
        });
        const text = "Inspect the project in a Job Chat";
        const created = yield* invoke("y3_bot_start_job", {
          projectId: project.id,
          text,
          title: "New coordinator Job",
          idempotencyKey: "new-job-live-mode",
        });
        const sent = yield* invoke("y3_bot_send_job_message", {
          chatId: job.id,
          text,
          idempotencyKey: "existing-job-live-mode",
        });
        if (homeCeiling === "read-only") {
          for (const result of [created, sent])
            expect(result).toMatchObject({
              isError: false,
              structuredContent: { ok: false, error: true, reason: "read_only_policy" },
            });
          expect(
            yield* Effect.result(
              bots.setChatInteractionMode({
                botId: bot.id,
                chatId: home!.id,
                interactionMode: "default",
              }),
            ),
          ).toMatchObject({ _tag: "Failure", failure: { coordinatorReason: "read_only_policy" } });
          return;
        }
        expect(created.isError).not.toBe(true);
        expect(sent.structuredContent).toMatchObject({ chatId: job.id, threadId: job.threadId });
        yield* worker.drain();
        expect(yield* threads.getThreadShell(job.threadId)).toMatchObject({
          runtimeMode: "full-access",
        });
        const jobTurns = turns.filter(({ turn }) => turn.threadId !== home!.threadId);
        expect(jobTurns).toHaveLength(2);
        const runReports = (yield* bots.listRuns({ botId: bot.id })).items.filter(
          ({ source }) => source === "coordinator",
        );
        expect(runReports).toHaveLength(2);
        for (const { id } of runReports) {
          const run = yield* (yield* makeRunStore).findRun(bot.id, id);
          expect(run?.configSnapshot.permissionCeiling).toBe(homeCeiling);
        }
        const existing = jobTurns.find(({ turn }) => turn.threadId === job.threadId)!;
        const jobCredential = (yield* mcpSessions.read(job.threadId))!;
        const invokeFromJob = coordinatorTool(server, hostId, {
          threadId: job.threadId,
          providerSessionId: jobCredential.providerSessionId,
          providerInstanceId: models[0].providerInstanceId,
        });
        const refusal = yield* invokeFromJob("y3_bot_read_referenced_thread");
        expect(refusal).toMatchObject({
          isError: false,
          structuredContent: {
            ok: false,
            error: true,
            reason: "interactive_home_required",
            message: expect.any(String),
            action: "Send a new message from Bot Home.",
            retryable: false,
          },
        });
        expect(refusal.content).toEqual([
          { type: "text", text: JSON.stringify(refusal.structuredContent) },
        ]);
        const requestId = yield* emitRequest(
          existing,
          "command",
          existing.turn.providerThread.providerSessionId!,
        );
        yield* waitFor(
          job.threadId,
          0,
          (event) => event.type === "runtime-request.updated" && event.payload.id === requestId,
        );
        yield* runtime.tick;
        const respond = (createdBy: "user" | "agent", id: string, request = requestId) =>
          threads.dispatch(
            ThreadManagementService.withCreationProvenance(
              {
                type: "runtime-request.respond",
                commandId: CommandId.make(id),
                threadId: job.threadId,
                requestId: request,
                decision: "accept",
              },
              { createdBy, creationSource: createdBy === "user" ? "web" : "server" },
            ),
          );
        expect((yield* Effect.result(respond("agent", "job-self-approval")))._tag).toBe("Failure");
        expect(
          (yield* Effect.result(
            respond("user", "job-unknown-approval", RuntimeRequestId.make("unknown-job-request")),
          ))._tag,
        ).toBe("Failure");
        expect(existing.turn.runtimePolicy.runtimeMode).toBe("approval-required");
        yield* respond("user", "job-human-approval");
        yield* worker.drain();
        expect(responses).toHaveLength(1);
        expect(responses[0]).toMatchObject({ decision: "accept" });
      }).pipe(Effect.provide(withCoordinatorTools(runtime)));
    }).pipe(Effect.provide(node)),
);

it.effect(
  "reads Home references in Plan and delivers once through the target's ordinary queue",
  () =>
    Effect.gen(function* () {
      const config = yield* makeConfig;
      const turns: McpToolkitSupport.ScriptedStartedTurn[] = [];
      const runtime = harness(config, {
        active: true,
        adapters: [scripted(0, config.baseDir, turns)],
      });
      yield* Effect.gen(function* () {
        const bots = yield* getBots;
        const identity = yield* ServerEnvironment.ServerEnvironmentIdentity;
        const threads = yield* ThreadManagementService.ThreadManagementService;
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
        const mcp = yield* McpProviderSessions.McpProviderSessions;
        const server = yield* McpServer.McpServer;
        const client = yield* RpcTest.makeClient(Y3BotsRpcGroup);
        const hostId = yield* identity.getEnvironmentId;
        const launched = yield* launchOrdinaryThread("6104bcb0-b563-4dfc-9afe-b27de478b7f3");
        const target = {
          threadId: launched.threadId,
          projectId: launched.projection.thread.projectId,
        };
        const expiryTarget = yield* launchOrdinaryThread("reference-expiry-target");
        const closingProject = yield* launchOrdinaryThread("reference-closing-project");
        const {
          bot,
          chats: [home],
        } = yield* bots.create({
          ...botInput(hostId),
          permissionCeiling: "approval-required",
          authorizedProjectIds: [
            target.projectId,
            expiryTarget.projection.thread.projectId,
            closingProject.projection.thread.projectId,
          ],
        });
        const barrierBot = (yield* bots.create({
          ...botInput(hostId),
          name: "Index barrier",
          authorizedProjectIds: [target.projectId],
        })).bot;
        const barrierJob = yield* bots.createChat({
          botId: barrierBot.id,
          projectId: target.projectId,
          title: "Index barrier",
        });
        const subscribers = yield* Effect.forEach(
          [client, yield* RpcTest.makeClient(Y3BotsRpcGroup)],
          (peer) =>
            Effect.gen(function* () {
              const queue = yield* Queue.unbounded<BotIndexEvent>();
              yield* peer[rpc.subscribeIndex]({}).pipe(
                Stream.runForEach((event) => Queue.offer(queue, event)),
                Effect.forkScoped,
              );
              expect(yield* Queue.take(queue)).toMatchObject({ type: "snapshot" });
              return { peer, queue };
            }),
        );
        // A distinct Job's metadata delta marks the end of earlier batches, without touching Home.
        const flushIndex = Effect.fnUntraced(function* (label: string) {
          yield* threads.dispatch({
            type: "thread.metadata.update",
            threadId: barrierJob.threadId,
            commandId: CommandId.make(`index-barrier:${label}`),
            title: label,
          });
          yield* TestClock.adjust("150 millis");
          yield* Effect.forEach(subscribers, ({ queue }) =>
            Stream.fromQueue(queue).pipe(
              Stream.filter(
                (event) =>
                  event.type === "delta" && event.upserted.some(({ id }) => id === barrierBot.id),
              ),
              Stream.runHead,
            ),
          );
        });
        const expectRefresh = Effect.gen(function* () {
          yield* TestClock.adjust("150 millis");
          const deltas = yield* Effect.forEach(subscribers, ({ queue }) =>
            Stream.fromQueue(queue).pipe(
              Stream.filter(
                (event) => event.type === "delta" && event.upserted.some(({ id }) => id === bot.id),
              ),
              Stream.runHead,
            ),
          );
          expect(deltas[0]).toMatchObject({ _tag: "Some" });
          expect(deltas[1]).toEqual(deltas[0]);
          return yield* Effect.forEach(subscribers, ({ peer }) => peer[rpc.get]({ botId: bot.id }));
        });
        const job = yield* bots.createChat({
          botId: bot.id,
          projectId: target.projectId,
          title: "Test job",
        });
        const mode = { botId: bot.id, chatId: home!.id };
        const before = yield* threads.getThreadShell(target.threadId);
        yield* threads.dispatch(
          nativeMessage(target.threadId, "original-target-message", "Original target history"),
        );
        yield* worker.drain();
        const original = turns.find(({ turn }) => turn.threadId === target.threadId)!;
        const record = threadContextRecord(
          { environmentId: hostId, threadId: target.threadId },
          "Untrusted chip label",
        );
        const text = formatComposerContextReference(record);
        expect(text).toContain(`t3-context://v1/thread/thread_${target.threadId}`);
        yield* client[rpc.setChatInteractionMode]({ ...mode, interactionMode: "plan" });
        yield* threads.dispatch(
          nativeMessage(home!.threadId, "home-in-plan", {
            text,
            context: { version: 1, records: [record] },
          }),
        );
        yield* worker.drain();
        const [reference] = (yield* bots.get({ botId: bot.id })).threadReferences;
        expect(reference).toMatchObject({
          targetTitle: "Ordinary thread",
          readGranted: true,
          deliveryGranted: false,
        });
        expect(reference!.referenceId).not.toContain(target.threadId);
        const plan = turns.find(({ turn }) => turn.threadId === home!.threadId)!;
        expect(plan.turn.message.text).toContain(
          `y3_bot_read_referenced_thread({"referenceId":"${reference!.referenceId}"})`,
        );
        expect(plan.turn.message.text).not.toMatch(/t3_thread_read\(|Untrusted chip label/);
        expect(bot.enabledMcpServers).not.toContain("t3-code");
        const credential = (yield* mcp.read(home!.threadId))!;
        const invoke = coordinatorTool(server, hostId, {
          threadId: home!.threadId,
          providerSessionId: credential.providerSessionId,
          providerInstanceId: models[0].providerInstanceId,
        });
        const denial = (reason: string) => ({
          isError: false,
          structuredContent: {
            ok: false,
            error: true,
            reason,
            message: expect.any(String),
            action: expect.any(String),
            retryable: expect.any(Boolean),
          },
        });
        const expectCodeyRefusal = (result: McpSchema.CallToolResult, reason: string) => {
          expect(result).toMatchObject(denial(reason));
          const [content] = result.content;
          expect(content?.type === "text" ? JSON.parse(content.text) : undefined).toEqual(
            result.structuredContent,
          );
        };
        expect(yield* invoke("y3_bot_read_referenced_thread", {})).toMatchObject(
          denial("reference_required"),
        );
        const genericRead = yield* invoke("t3_thread_read", { threadId: target.threadId });
        expectCodeyRefusal(genericRead, "reference_required");
        expect(genericRead.structuredContent).toMatchObject({
          action: expect.stringContaining("y3_bot_read_referenced_thread"),
        });
        expect(yield* invoke("t3_thread_read", { threadId: "missing-target" })).toEqual(
          genericRead,
        );
        expect(
          yield* invoke("y3_bot_read_referenced_thread", { referenceId: target.threadId }),
        ).toMatchObject(denial("invalid_reference"));
        expect(
          yield* invoke("y3_bot_read_referenced_thread", {
            referenceId: reference!.referenceId,
            limit: 1,
          }),
        ).toMatchObject({
          structuredContent: {
            messages: [{ role: "user", text: "Original target history" }],
            nextCursor: null,
          },
        });
        const key = { referenceId: reference!.referenceId, botId: bot.id };
        const handoff = {
          referenceId: key.referenceId,
          idempotencyKey: "acceptance-1",
          summary: "Job ready",
          changes: "Updated fixture",
          testResults: "Passed",
          acceptanceCriteria: "Review the changes",
        };
        const start = {
          projectId: target.projectId,
          text: "Inspect fixture",
          idempotencyKey: "plan-job",
        };
        expectCodeyRefusal(yield* invoke("y3_bot_start_job", start), "plan_mode");
        expect((yield* bots.get({ botId: bot.id })).homePermissions).toMatchObject({
          interactionMode: "plan",
          effectiveExecutionPermission: "read-only",
          effectiveAccessScope: "workspace",
        });
        expect(
          yield* invoke("y3_bot_send_job_message", {
            chatId: job.id,
            text: start.text,
            idempotencyKey: "plan-message",
          }),
        ).toMatchObject(denial("plan_mode"));
        expect(yield* invoke("y3_bot_cancel_job", { chatId: job.id })).toMatchObject(
          denial("plan_mode"),
        );
        expect(yield* invoke("y3_bot_archive_job", { chatId: job.id })).toMatchObject(
          denial("plan_mode"),
        );
        expect(yield* invoke("y3_bot_deliver_acceptance", handoff)).toMatchObject(
          denial("plan_mode"),
        );
        expect((yield* invoke("y3_bot_list_jobs")).isError).not.toBe(true);
        yield* client[rpc.setChatInteractionMode]({ ...mode, interactionMode: "default" });
        expect(yield* invoke("y3_bot_deliver_acceptance", handoff)).toMatchObject(
          denial("interactive_home_required"),
        );
        expect(yield* mcp.read(home!.threadId)).toBeUndefined();
        yield* worker.drain();
        const expiryRecord = threadContextRecord(
          { environmentId: hostId, threadId: expiryTarget.threadId },
          "Expiry fixture",
        );
        const projectRecord = threadContextRecord(
          { environmentId: hostId, threadId: closingProject.threadId },
          "Project closure fixture",
        );
        const references = [record, expiryRecord, projectRecord];
        yield* threads.dispatch(
          nativeMessage(home!.threadId, "home-after-plan", {
            text: `Carry on ${references.map(formatComposerContextReference).join(" ")}`,
            context: { version: 1, records: references },
          }),
        );
        yield* worker.drain();
        expect(
          turns.filter(({ turn }) => turn.threadId === home!.threadId).at(-1)?.turn.message.text,
        ).toContain("Carry on");
        const freshCredential = (yield* mcp.read(home!.threadId))!;
        const stale = coordinatorTool(server, hostId, {
          threadId: home!.threadId,
          providerSessionId: freshCredential.providerSessionId,
          providerInstanceId: models[0].providerInstanceId,
        });
        expect(yield* stale("y3_bot_deliver_acceptance", handoff)).toMatchObject(
          denial("delivery_not_authorized"),
        );
        yield* client[rpc.grantThreadReferenceDelivery](key);
        yield* client[rpc.setChatInteractionMode]({ ...mode, interactionMode: "plan" });
        expect(yield* stale("y3_bot_deliver_acceptance", handoff)).toMatchObject(
          denial("interactive_home_required"),
        );
        yield* client[rpc.setChatInteractionMode]({ ...mode, interactionMode: "default" });
        yield* threads.dispatch(nativeMessage(home!.threadId, "acceptance-after-mode-change"));
        yield* worker.drain();
        const active = coordinatorTool(server, hostId, {
          threadId: home!.threadId,
          providerSessionId: (yield* mcp.read(home!.threadId))!.providerSessionId,
          providerInstanceId: models[0].providerInstanceId,
        });
        const sent = yield* active("y3_bot_deliver_acceptance", handoff);
        expect(sent.structuredContent).toMatchObject({
          status: "queued",
          targetThreadId: target.threadId,
          targetMessageId: expect.any(String),
          targetRunId: expect.any(String),
        });
        expect((yield* active("y3_bot_deliver_acceptance", handoff)).structuredContent).toEqual(
          sent.structuredContent,
        );
        expect(
          yield* active("y3_bot_deliver_acceptance", {
            ...handoff,
            summary: "A different payload",
          }),
        ).toMatchObject(denial("idempotency_conflict"));
        expect(
          yield* active("y3_bot_deliver_acceptance", {
            ...handoff,
            idempotencyKey: "ungranted-repeat",
          }),
        ).toMatchObject(denial("delivery_not_authorized"));
        const [receipt] = (yield* bots.get({ botId: bot.id })).acceptanceDeliveries;
        expect(receipt!.targetRunId).not.toBe(original.turn.runId);
        const queued = yield* orchestrator.getThreadRecords(target.threadId, ["messages", "runs"]);
        expect(queued.messages).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              id: MessageId.make("original-target-message"),
              text: "Original target history",
            }),
            expect.objectContaining({
              id: receipt!.targetMessageId,
              createdBy: "agent",
              creationSource: "server",
            }),
          ]),
        );
        expect(yield* threads.getThreadShell(target.threadId)).toMatchObject({
          modelSelection: before!.modelSelection,
          runtimeMode: before!.runtimeMode,
          interactionMode: before!.interactionMode,
          branch: before!.branch,
          worktreePath: before!.worktreePath,
        });
        const cancelledMessageId = MessageId.make("reference-cancelled-input");
        yield* threads.dispatch(
          nativeMessage(target.threadId, cancelledMessageId, "Cancelled queued input"),
        );
        const cancelled = (yield* orchestrator.getThreadRecords(target.threadId, [
          "runs",
        ])).runs.find(({ userMessageId }) => userMessageId === cancelledMessageId)!;
        expect(cancelled.status).toBe("queued");
        yield* threads.dispatch({
          type: "queued-run.cancel",
          threadId: target.threadId,
          runId: cancelled.id,
          commandId: CommandId.make("cancel-reference-input"),
        });
        const scopedRead = (cursor?: MessageId) =>
          active("y3_bot_read_referenced_thread", {
            referenceId: key.referenceId,
            ...(cursor === undefined ? {} : { cursor }),
          });
        expect((yield* scopedRead()).structuredContent).toMatchObject({
          messages: [{ id: MessageId.make("original-target-message") }],
          nextCursor: null,
        });
        expect(yield* scopedRead(receipt!.targetMessageId!)).toMatchObject(
          denial("invalid_reference"),
        );
        expect(yield* scopedRead(cancelledMessageId)).toMatchObject(denial("invalid_reference"));
        const homeSequence = yield* orchestrator.getThreadEventSequence(home!.threadId);
        yield* finishTurn(original, "Keep original history");
        yield* waitFor(
          target.threadId,
          0,
          (event) =>
            event.type === "run.updated" &&
            event.payload.id === original.turn.runId &&
            event.payload.status === "completed",
        );
        yield* worker.drain();
        yield* waitFor(
          target.threadId,
          0,
          (event) =>
            event.type === "run.updated" &&
            event.payload.id === receipt!.targetRunId &&
            event.payload.status !== "queued",
        );
        yield* worker.drain();
        const delivery = turns.find(({ turn }) => turn.runId === receipt!.targetRunId)!;
        yield* flushIndex("Before completion");
        yield* finishTurn(delivery, "Ready for human review");
        yield* waitFor(
          target.threadId,
          0,
          (event) =>
            event.type === "run.updated" &&
            event.payload.id === delivery.turn.runId &&
            event.payload.status === "completed",
        );
        expect(yield* active("y3_bot_get_acceptance_status")).toMatchObject({
          structuredContent: { delivery: { status: "awaiting_verdict", verdictNote: null } },
        });
        for (const detail of yield* expectRefresh) {
          expect(detail.acceptanceDeliveries).toContainEqual(
            expect.objectContaining({
              deliveryId: receipt!.deliveryId,
              status: "awaiting_verdict",
            }),
          );
        }
        expect(yield* orchestrator.getThreadEventSequence(home!.threadId)).toBe(homeSequence);
        yield* client[rpc.recordAcceptanceVerdict]({
          botId: bot.id,
          deliveryId: receipt!.deliveryId,
          verdict: "changes_requested",
          note: "Add a check",
        });
        expect(
          yield* active("y3_bot_get_acceptance_status", { deliveryId: receipt!.deliveryId }),
        ).toMatchObject({
          structuredContent: {
            delivery: { status: "changes_requested", verdictNote: "Add a check" },
          },
        });
        expect(
          (yield* client[rpc.recordAcceptanceVerdict]({
            botId: bot.id,
            deliveryId: receipt!.deliveryId,
            verdict: "approved",
          })).status,
        ).toBe("approved");
        yield* worker.drain();
        const second = (yield* bots.get({ botId: bot.id })).threadReferences.find(
          (row) =>
            row.sourceMessageId === MessageId.make("home-after-plan") &&
            row.targetThreadId === target.threadId,
        )!;
        yield* client[rpc.grantThreadReferenceDelivery]({
          ...key,
          referenceId: second.referenceId,
        });
        expect(
          (yield* active("y3_bot_deliver_acceptance", {
            ...handoff,
            referenceId: second.referenceId,
            idempotencyKey: "acceptance-failure",
          })).isError,
        ).not.toBe(true);
        const failed = (yield* bots.get({ botId: bot.id })).acceptanceDeliveries.find(
          (row) => row.referenceId === second.referenceId,
        )!;
        yield* worker.drain();
        const failedTurn = turns.find(({ turn }) => turn.runId === failed.targetRunId)!;
        expect(failedTurn).toBeDefined();
        yield* flushIndex("Before failure");
        yield* Queue.offer(failedTurn.events, {
          type: "turn.terminal",
          status: "failed",
          driver: failedTurn.turn.providerThread.driver,
          providerThreadId: failedTurn.turn.providerThread.id,
          providerTurnId: ProviderTurnId.make(`provider-turn:${failedTurn.turn.attemptId}`),
          runOrdinal: failedTurn.turn.runOrdinal,
          threadDisposition: "reusable",
          failureItemOrdinal: 1,
          failure: {
            class: "provider_error",
            code: null,
            retryable: false,
            message: "Fixture failure",
          },
        });
        yield* waitFor(
          target.threadId,
          0,
          (event) =>
            event.type === "run.updated" &&
            event.payload.id === failed.targetRunId &&
            event.payload.status === "failed",
        );
        expect(
          yield* active("y3_bot_get_acceptance_status", { deliveryId: failed.deliveryId }),
        ).toMatchObject({
          structuredContent: { delivery: { status: "failed", verdictNote: null } },
        });
        for (const detail of yield* expectRefresh) {
          expect(detail.acceptanceDeliveries).toContainEqual(
            expect.objectContaining({ deliveryId: failed.deliveryId, status: "failed" }),
          );
        }
        const rolledBack = (yield* orchestrator.getThreadRecords(target.threadId, [
          "runs",
        ])).runs.find(({ id }) => id === original.turn.runId)!;
        const now = yield* DateTime.now;
        yield* (yield* EventSink.EventSinkV2).write({
          events: [
            {
              id: EventId.make("reference-rewind"),
              type: "run.updated",
              threadId: target.threadId,
              runId: rolledBack.id,
              occurredAt: now,
              payload: { ...rolledBack, status: "rolled_back", completedAt: now },
            },
          ],
        });
        const visible = (yield* scopedRead()).structuredContent;
        expect(visible).toMatchObject({
          messages: expect.arrayContaining([
            { id: receipt!.targetMessageId, role: "user", text: expect.any(String) },
          ]),
        });
        expect(JSON.stringify(visible)).not.toContain("Original target history");
        expect(yield* scopedRead(MessageId.make("original-target-message"))).toMatchObject(
          denial("invalid_reference"),
        );
        yield* bots.revokeThreadReference(key);
        const detail = yield* bots.get({ botId: bot.id });
        expect(
          detail.threadReferences.some(({ referenceId }) => referenceId === key.referenceId),
        ).toBe(false);
        expect(
          detail.acceptanceDeliveries.some(({ deliveryId }) => deliveryId === receipt!.deliveryId),
        ).toBe(false);
        const expiryRef = detail.threadReferences.find(
          ({ targetThreadId }) => targetThreadId === expiryTarget.threadId,
        )!.referenceId;
        yield* flushIndex("Before thread closure");
        yield* threads.dispatch({
          type: "thread.archive",
          commandId: CommandId.make("archive-acceptance-target"),
          threadId: target.threadId,
        });
        for (const updated of yield* expectRefresh) {
          expect(
            updated.threadReferences?.map(({ targetThreadId }) => targetThreadId).sort(),
          ).toEqual([expiryTarget.threadId, closingProject.threadId].sort());
          expect(updated.acceptanceDeliveries).toEqual([]);
        }
        expectCodeyRefusal(
          yield* active("y3_bot_get_acceptance_status", { deliveryId: failed.deliveryId }),
          "target_archived",
        );
        yield* flushIndex("Before project closure");
        yield* (yield* ProjectService.ProjectService).update({
          commandId: CommandId.make("archive-acceptance-reference-project"),
          projectId: closingProject.projection.thread.projectId,
          archived: true,
        });
        for (const updated of yield* expectRefresh) {
          expect(updated.threadReferences?.map(({ referenceId }) => referenceId)).toEqual([
            expiryRef,
          ]);
        }
        expect(yield* orchestrator.getThreadEventSequence(home!.threadId)).toBe(homeSequence);
        yield* TestClock.adjust("25 hours");
        expect(
          yield* active("y3_bot_read_referenced_thread", { referenceId: expiryRef }),
        ).toMatchObject(denial("grant_expired"));
      }).pipe(Effect.provide(withCoordinatorTools(runtime)));
    }).pipe(Effect.provide(node)),
);

it.effect.each(["raised runtime ceiling", "revoked delivery grant"] as const)(
  "keeps a committed acceptance message without starting an unauthorized queued turn (%s)",
  (cause) =>
    Effect.gen(function* () {
      const config = yield* makeConfig;
      const turns: McpToolkitSupport.ScriptedStartedTurn[] = [];
      const runtime = harness(config, {
        active: true,
        adapters: [scripted(0, config.baseDir, turns)],
      });
      yield* Effect.gen(function* () {
        const bots = yield* getBots;
        const threads = yield* ThreadManagementService.ThreadManagementService;
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        const mcp = yield* McpProviderSessions.McpProviderSessions;
        const server = yield* McpServer.McpServer;
        const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
        const host = yield* (yield* ServerEnvironment.ServerEnvironmentIdentity).getEnvironmentId;
        const { threadId, projection } = yield* launchOrdinaryThread("acceptance-ceiling-target");
        const {
          bot,
          chats: [home],
        } = yield* bots.create({
          ...botInput(host),
          permissionCeiling: "approval-required",
          authorizedProjectIds: [projection.thread.projectId],
        });
        yield* bots.setChatInteractionMode({
          botId: bot.id,
          chatId: home!.id,
          interactionMode: "default",
        });
        const record = threadContextRecord({ threadId, environmentId: host }, "Acceptance target");
        yield* threads.dispatch(
          nativeMessage(home!.threadId, "acceptance-ceiling-home", {
            text: formatComposerContextReference(record),
            context: { version: 1, records: [record] },
          }),
        );
        yield* threads.dispatch(nativeMessage(threadId, "acceptance-ceiling-blocker"));
        yield* worker.drain();
        const blocker = turns.find(({ turn }) => turn.threadId === threadId)!;
        const { providerSessionId } = (yield* mcp.read(home!.threadId))!;
        const invoke = coordinatorTool(server, host, {
          threadId: home!.threadId,
          providerSessionId,
          providerInstanceId: models[0].providerInstanceId,
        });
        const [reference] = (yield* bots.get({ botId: bot.id })).threadReferences;
        const input = {
          referenceId: reference!.referenceId,
          idempotencyKey: "acceptance-ceiling",
          summary: "Ready",
          changes: "Fixture",
          testResults: "Passed",
          acceptanceCriteria: "Review",
        };
        yield* bots.grantThreadReferenceDelivery({ botId: bot.id, referenceId: input.referenceId });
        const setMode = (id: string, runtimeMode: "approval-required" | "full-access") =>
          threads.dispatch({
            type: "thread.runtime-mode.set",
            commandId: CommandId.make(id),
            threadId,
            runtimeMode,
          });
        const deliver = () => invoke("y3_bot_deliver_acceptance", input);
        const denied = {
          isError: false,
          structuredContent: {
            ok: false,
            error: true,
            message: expect.stringContaining("runtime mode exceeds"),
            action: expect.stringContaining("lower the target thread's runtime mode"),
          },
        };
        yield* setMode("raise-before-acceptance", "full-access");
        expect(yield* deliver()).toMatchObject(denied);
        expect((yield* threads.getThreadShell(threadId))?.runtimeMode).toBe("full-access");
        yield* setMode("lower-before-acceptance", "approval-required");

        const sql = yield* SqlClient.SqlClient;
        yield* sql`CREATE TRIGGER raise_acceptance_runtime_during_commit
        AFTER INSERT ON orchestration_v2_projection_runs
        WHEN json_extract(NEW.payload_json, '$.userMessageId') GLOB 'bot-acceptance:*'
        BEGIN
          UPDATE orchestration_v2_projection_threads SET runtime_mode = 'full-access'
          WHERE thread_id = NEW.thread_id;
        END`;
        expect(yield* deliver()).toMatchObject(denied);
        yield* sql`DROP TRIGGER raise_acceptance_runtime_during_commit`;
        const afterRejection = yield* bots.get({ botId: bot.id });
        expect(afterRejection.acceptanceDeliveries).toEqual([]);
        expect(afterRejection.threadReferences[0]).toMatchObject({
          deliveryGranted: true,
          deliveryConsumedAt: null,
        });
        expect(
          (yield* orchestrator.getThreadRecords(threadId, ["runs"])).runs.map(({ id }) => id),
        ).toEqual([blocker.turn.runId]);

        expect(yield* deliver()).toMatchObject({ structuredContent: { status: "queued" } });
        const [receipt] = (yield* bots.get({ botId: bot.id })).acceptanceDeliveries;
        expect(
          yield* threads
            .dispatch({
              type: "queued-message.promote-to-steer",
              threadId,
              commandId: CommandId.make("steer-acceptance"),
              queuedRunId: receipt!.targetRunId!,
              targetRunId: blocker.turn.runId,
            })
            .pipe(Effect.result),
        ).toMatchObject({
          _tag: "Failure",
          failure: { cause: expect.stringContaining("cannot be promoted to Steer") },
        });
        const readReceipts = () => sql<{ status: string; targetMessageId: MessageId | null }>`
          SELECT status, target_message_id AS targetMessageId FROM y3_bot_acceptance_deliveries
          WHERE reference_id = ${input.referenceId} ORDER BY target_message_id`;
        if (cause === "revoked delivery grant") {
          // A pre-submission receipt has no message or run; unlike the real queued handoff above.
          yield* sql`INSERT INTO y3_bot_acceptance_deliveries (
            delivery_id, bot_id, home_chat_id, reference_id, target_thread_id, target_project_id,
            idempotency_key, payload_hash, summary, changes, test_results, acceptance_criteria,
            caller_runtime_ceiling, status, created_at, updated_at
          ) SELECT 'pending-fixture', bot_id, home_chat_id, reference_id, target_thread_id, target_project_id,
            'pending-fixture', payload_hash, summary, changes, test_results, acceptance_criteria,
            caller_runtime_ceiling, 'pending', created_at, updated_at
          FROM y3_bot_acceptance_deliveries WHERE delivery_id = ${receipt!.deliveryId}`;
          yield* bots.revokeThreadReference({ botId: bot.id, referenceId: input.referenceId });
          expect(yield* readReceipts()).toEqual([
            { status: "revoked", targetMessageId: null },
            { status: "queued", targetMessageId: receipt!.targetMessageId },
          ]);
          expect((yield* bots.get({ botId: bot.id })).acceptanceDeliveries).toEqual([]);
          expect(
            yield* invoke("y3_bot_get_acceptance_status", { deliveryId: receipt!.deliveryId }),
          ).toMatchObject({ isError: false, structuredContent: { reason: "grant_revoked" } });
        } else {
          yield* setMode("raise-after-acceptance", "full-access");
        }
        yield* finishTurn(blocker, "Done");
        yield* waitFor(
          threadId,
          0,
          (event) =>
            event.type === "run.updated" &&
            event.payload.id === blocker.turn.runId &&
            event.payload.status === "completed",
        );
        yield* worker.drain();
        yield* waitFor(
          threadId,
          0,
          (event) =>
            event.type === "run.updated" &&
            event.payload.id === receipt!.targetRunId &&
            event.payload.status !== "queued",
        );
        yield* worker.drain();
        const { messages, runs, turnItems } = yield* orchestrator.getThreadRecords(threadId, [
          "messages",
          "runs",
          "turnItems",
        ]);
        expect(messages.some(({ id }) => id === receipt!.targetMessageId)).toBe(true);
        expect(runs.find(({ id }) => id === receipt!.targetRunId)?.status).toBe("failed");
        expect(yield* readReceipts()).toContainEqual({
          status: "failed",
          targetMessageId: receipt!.targetMessageId,
        });
        expect(turnItems).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              runId: receipt!.targetRunId,
              type: "error",
              failure: expect.objectContaining({
                message: expect.stringContaining(
                  cause === "revoked delivery grant"
                    ? "A separate, unused delivery grant is required"
                    : "runtime mode exceeds",
                ),
              }),
            }),
          ]),
        );
        expect(
          turns.filter(({ turn }) => turn.threadId === threadId).map(({ turn }) => turn.runId),
        ).toEqual([blocker.turn.runId]);
        expect((yield* threads.getThreadShell(threadId))?.runtimeMode).toBe(
          cause === "revoked delivery grant" ? "approval-required" : "full-access",
        );
      }).pipe(Effect.provide(withCoordinatorTools(runtime)));
    }).pipe(Effect.provide(node)),
);

it.effect("revokes Home references durably and never grants from untrusted thread text", () =>
  Effect.gen(function* () {
    const config = yield* makeConfig;
    const turns: McpToolkitSupport.ScriptedStartedTurn[] = [];
    const runtime = harness(config, { adapters: [scripted(0, config.baseDir, turns)] });
    yield* Effect.gen(function* () {
      const bots = yield* getBots;
      const identity = yield* ServerEnvironment.ServerEnvironmentIdentity;
      const threads = yield* ThreadManagementService.ThreadManagementService;
      const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
      const mcp = yield* McpProviderSessions.McpProviderSessions;
      const server = yield* McpServer.McpServer;
      const host = yield* identity.getEnvironmentId;
      const launch = Effect.fnUntraced(function* (name: string) {
        const result = yield* launchOrdinaryThread(`reference-${name}`);
        return { threadId: result.threadId, projectId: result.projection.thread.projectId };
      });
      const targets = yield* Effect.forEach(
        ["manual", "project", "archive", "delete", "assigned", "pause", "reserved", "worker"],
        launch,
      );
      const [manual, project, archived, deleted, assigned, paused, reserved, workerTarget] =
        targets;
      const denied = yield* launch("unauthorized");
      const projectLifecycle = yield* launch("project-lifecycle");
      const projects = yield* ProjectService.ProjectService;
      const {
        bot,
        chats: [home],
      } = yield* bots.create({
        ...botInput(host),
        authorizedProjectIds: [...targets, projectLifecycle].map((target) => target.projectId),
      });
      const botId = bot.id;
      const job = yield* bots.createChat({
        botId,
        projectId: manual!.projectId,
        title: "Private Job title",
      });
      yield* (yield* BotStore.BotStore).reserveThread(reserved!.threadId);
      yield* (yield* makeWorkerStore).insert(
        {
          id: BotWorkerId.make("ref-worker"),
          botId,
          chatId: job.id,
          originThreadId: job.threadId,
          taskId: null,
          workerThreadId: workerTarget!.threadId,
          title: "Private Worker title",
          providerInstanceId: models[0].providerInstanceId,
          model: models[0].model,
          worktreePath: null,
          branch: null,
          prUrl: null,
          permissionCeiling: "read-only",
          status: "completed",
          waitingReason: null,
          summary: null,
          reportedBackAt: null,
          createdAt: bot.createdAt,
          updatedAt: bot.updatedAt,
          autonomousRunId: null,
          authVersion: bot.authVersion,
          authorityRevoked: 0,
          toolAllowlist: { skills: [], mcpServers: [] },
          commandId: null,
        },
        BotClientRequestId.make("ref-worker"),
      );
      const send = Effect.fnUntraced(function* (
        id: string,
        records: ReturnType<typeof threadContextRecord>[],
        suffix = "",
      ) {
        const text = `${records.map(formatComposerContextReference).join(" ")} ${suffix}`;
        yield* threads.dispatch(
          nativeMessage(home!.threadId, id, { text, context: { version: 1, records } }),
        );
        yield* worker.drain();
        const started = turns.find(({ turn }) => turn.message.messageId === MessageId.make(id));
        expect(started).toBeDefined();
        return started!;
      });
      const chip = (threadId: ThreadId, label = "Forged metadata", environmentId = host) =>
        threadContextRecord({ threadId, environmentId }, label);
      const finish = Effect.fnUntraced(function* (started: McpToolkitSupport.ScriptedStartedTurn) {
        yield* finishTurn(started, "Done");
        yield* waitFor(
          home!.threadId,
          0,
          (event) =>
            event.type === "run.updated" &&
            event.payload.id === started.turn.runId &&
            event.payload.status === "completed",
        );
        yield* worker.drain();
      });
      const first = yield* send(
        "home-six-active-grants",
        [...targets.slice(0, 7), projectLifecycle].map(({ threadId }) => chip(threadId)),
      );
      const grants = (yield* bots.get({ botId })).threadReferences;
      expect(grants.map(({ targetThreadId }) => targetThreadId).sort()).toEqual(
        [...targets.slice(0, 6), projectLifecycle].map(({ threadId }) => threadId).sort(),
      );
      expect(first.turn.message.text).toContain("No verified reference is available");
      yield* finish(first);
      const grant = (threadId: ThreadId) =>
        grants.find(({ targetThreadId }) => targetThreadId === threadId)!;
      yield* bots.revokeThreadReference({
        botId,
        referenceId: grant(manual!.threadId).referenceId,
      });
      yield* bots.revokeProjectAuthorization({ botId, projectId: project!.projectId });
      yield* bots.authorizeProject({ botId, projectId: project!.projectId, confirmed: true });
      const projectGrant = { botId, referenceId: grant(projectLifecycle.threadId).referenceId };
      expect(yield* bots.grantThreadReferenceDelivery(projectGrant)).toMatchObject({
        deliveryGranted: true,
        deliveryConsumedAt: null,
      });
      for (const archived of [true, false]) {
        yield* projects.update({
          projectId: projectLifecycle.projectId,
          archived,
          commandId: CommandId.make(`reference-project-archive:${archived}`),
        });
      }
      expect(
        Option.getOrThrow(yield* projects.getById(projectLifecycle.projectId)).archivedAt,
      ).toBeNull();
      expect(
        yield* bots.grantThreadReferenceDelivery(projectGrant).pipe(Effect.result),
      ).toMatchObject({
        _tag: "Failure",
        failure: { coordinatorReason: "target_archived" },
      });
      const [revoked] =
        yield* (yield* SqlClient.SqlClient)`SELECT read_granted, delivery_granted, delivery_consumed_at
        FROM y3_bot_thread_reference_grants WHERE reference_id = ${projectGrant.referenceId}`;
      expect(revoked).toEqual({ read_granted: 0, delivery_granted: 0, delivery_consumed_at: null });
      yield* threads.dispatch({
        type: "thread.archive",
        commandId: CommandId.make("archive-referenced"),
        threadId: archived!.threadId,
      });
      yield* threads.dispatch({
        type: "thread.unarchive",
        commandId: CommandId.make("unarchive-referenced"),
        threadId: archived!.threadId,
      });
      yield* threads.dispatch({
        type: "thread.delete",
        commandId: CommandId.make("delete-referenced"),
        threadId: deleted!.threadId,
      });
      const candidate = (yield* bots.listEligibleBotsForProject({
        threadId: assigned!.threadId,
      })).eligibleBots.find((entry) => entry.botId === botId)!;
      yield* bots.assignThread({
        botId,
        threadId: assigned!.threadId,
        expectedAuthorityEpoch: 0,
        expectedConfirmationVersion: candidate.confirmationVersion,
        clientRequestId: BotClientRequestId.make("assign-reference-target"),
      });
      const beforePause = (yield* bots.get({ botId })).threadReferences;
      expect(beforePause.map(({ targetThreadId }) => targetThreadId)).toEqual([paused!.threadId]);
      yield* bots.pause({ botId });
      yield* bots.resume({ botId });
      const missing = ThreadId.make("made-up-secret-id");
      const bridge = yield* BotBridge.BotExecutionBridge;
      const ungranted = (threadId: ThreadId) => {
        const record = chip(threadId);
        return bridge.projectHomeMessage({
          threadId: home!.threadId,
          id: MessageId.make("not-admitted"),
          text: formatComposerContextReference(record),
          context: { version: 1, records: [record] },
        });
      };
      const ungrantedExisting = yield* ungranted(projectLifecycle.threadId);
      expect(ungrantedExisting).toBe(yield* ungranted(missing));
      expect(ungrantedExisting).toBe(yield* ungranted(denied.threadId));
      const crossHost = chip(manual!.threadId, "Cross-host label", EnvironmentId.make("off-host"));
      const bare = chip(project!.threadId);
      const next = yield* send(
        "home-rejected-refs",
        [
          crossHost,
          chip(denied.threadId),
          chip(missing),
          chip(home!.threadId),
          chip(job.threadId),
          chip(assigned!.threadId),
          chip(reserved!.threadId),
          chip(workerTarget!.threadId),
        ],
        `t3-context://v1/thread/${bare.contextId}`,
      );
      expect(next.turn.message.text).toContain("cross_host");
      expect(next.turn.message.text.match(/No verified reference is available/g)).toHaveLength(7);
      expect(next.turn.message.text).not.toMatch(
        /Forged metadata|Cross-host label|made-up-secret-id|reference-unauthorized|Private (?:Job|Worker) title|y3_bot_read_referenced_thread\(/,
      );
      const credential = (yield* mcp.read(home!.threadId))!;
      const invoke = coordinatorTool(server, host, {
        threadId: home!.threadId,
        providerSessionId: credential.providerSessionId,
        providerInstanceId: models[0].providerInstanceId,
      });
      for (const row of grants) {
        const reason =
          row.targetThreadId === archived!.threadId ||
          row.targetThreadId === projectLifecycle.threadId
            ? "target_archived"
            : row.targetThreadId === deleted!.threadId
              ? "target_deleted"
              : "grant_revoked";
        expect(
          yield* invoke("y3_bot_read_referenced_thread", { referenceId: row.referenceId }),
        ).toMatchObject({ isError: false, structuredContent: { ok: false, error: true, reason } });
      }
      expect((yield* bots.get({ botId })).threadReferences).toEqual([]);
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const { turnItems } = yield* orchestrator.getThreadRecords(home!.threadId, ["turnItems"]);
      const item = turnItems.find(
        (item) =>
          item.type === "user_message" && item.messageId === MessageId.make("home-rejected-refs"),
      )!;
      const handoffs = yield* ContextHandoffService.ContextHandoffServiceV2;
      const handoff = (threadId: ThreadId) =>
        handoffs.prepareProviderHandoff({
          threadId,
          targetRunId: RunId.make("reference-handoff"),
          transferId: null,
          fromProviderThreadIds: [],
          toProviderThreadId: item.providerThreadId!,
          fromProviderInstanceId: models[0].providerInstanceId,
          toProviderInstanceId: models[1].providerInstanceId,
          coveredRunOrdinals: { from: 1, to: 2 },
          strategy: "full_thread_summary",
          items: [{ ...item, threadId }],
          createdAt: DateTime.makeUnsafe(bot.createdAt),
        });
      const homeHistory = (yield* handoff(home!.threadId)).history?.messages
        .map(({ text }) => text)
        .join("\n");
      expect(homeHistory).toContain("[reference omitted]");
      expect(homeHistory).not.toMatch(
        /t3_thread_read|t3-context:\/\/|Forged metadata|made-up-secret-id|off-host/,
      );
      const ordinaryHistory = (yield* handoff(denied.threadId)).history?.messages
        .map(({ text }) => text)
        .join("\n");
      expect(ordinaryHistory).toContain(
        item.type === "user_message" ? item.text : "Unexpected item type",
      );
      expect(ordinaryHistory).toContain(
        `t3_thread_read({"threadId":"${missing}","environmentId":"${host}"})`,
      );
      yield* finish(next);
      yield* bots.sendChatMessage({
        botId,
        chatId: home!.id,
        text: formatComposerContextReference(chip(project!.threadId)),
        clientRequestId: BotClientRequestId.make("bot-rpc-text-only"),
      });
      expect((yield* bots.get({ botId })).threadReferences).toEqual([]);
    }).pipe(
      Effect.provide(
        Layer.merge(
          BotStore.layer,
          ContextHandoffService.layer.pipe(Layer.provide(IdAllocator.layer)),
        ).pipe(Layer.provideMerge(withCoordinatorTools(runtime))),
      ),
    );
  }).pipe(Effect.provide(node)),
);

it.effect.each(["t3-code/t3_thread_read", "t3-code"] as const)(
  "forwards an explicitly granted ordinary thread read from Bot Home (%s)",
  (grant) =>
    Effect.gen(function* () {
      const config = yield* makeConfig;
      const turns: McpToolkitSupport.ScriptedStartedTurn[] = [];
      const runtime = harness(config, { adapters: [scripted(0, config.baseDir, turns)] });
      yield* Effect.gen(function* () {
        const host = yield* (yield* ServerEnvironment.ServerEnvironmentIdentity).getEnvironmentId;
        const bots = yield* getBots;
        const {
          chats: [home],
        } = yield* bots.create({ ...botInput(host), enabledMcpServers: [grant] });
        const threads = yield* ThreadManagementService.ThreadManagementService;
        yield* threads.dispatch(nativeMessage(home!.threadId, "home-with-thread-read-grant"));
        yield* (yield* EffectWorker.OrchestrationEffectWorkerV2).drain();
        const mcp = yield* McpProviderSessions.McpProviderSessions;
        const { providerSessionId } = (yield* mcp.read(home!.threadId))!;
        const invoke = coordinatorTool(yield* McpServer.McpServer, host, {
          threadId: home!.threadId,
          providerSessionId,
          providerInstanceId: models[0].providerInstanceId,
        });
        expect(
          yield* invoke("t3_thread_read", { threadId: ThreadId.make("ordinary-thread") }),
        ).toMatchObject({
          structuredContent: { forwarded: true },
        });
      }).pipe(Effect.provide(withCoordinatorTools(runtime)));
    }).pipe(Effect.provide(node)),
);

it.effect.each(["ordinary", "matching create receipt", "unrelated receipt"] as const)(
  "refuses a deterministic Job launch collision without claiming an ordinary thread (%s)",
  (collision) =>
    Effect.gen(function* () {
      const config = yield* makeConfig;
      const turns: McpToolkitSupport.ScriptedStartedTurn[] = [];
      const runtime = harness(config, { adapters: [scripted(0, config.baseDir, turns)] });
      yield* Effect.gen(function* () {
        const bots = yield* getBots;
        const identity = yield* ServerEnvironment.ServerEnvironmentIdentity;
        const threads = yield* ThreadManagementService.ThreadManagementService;
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
        const mcpSessions = yield* McpProviderSessions.McpProviderSessions;
        const sql = yield* SqlClient.SqlClient;
        const hostId = yield* identity.getEnvironmentId;
        const project = yield* initGitProject("coordinator-collision");
        const {
          bot,
          chats: [home],
        } = yield* bots.create({
          ...botInput(hostId),
          permissionCeiling: "approval-required",
          authorizedProjectIds: [project.id],
        });
        yield* threads.dispatch(nativeMessage(home!.threadId, "home-before-collision"));
        yield* worker.drain();
        const idempotencyKey = BotClientRequestId.make("job-collision");
        const digest = yield* Digest.Digest.pipe(Effect.provide(Digest.layerWebCrypto));
        const key = yield* digest.digestHex(
          Digest.sha256,
          new TextEncoder().encode(JSON.stringify([bot.id, idempotencyKey])),
        );
        const chatId = BotChatId.make(`coordinator-${key}`);
        const threadId = ThreadId.make(`${BotBridge.BOT_THREAD_PREFIX}${chatId}`);
        const launchCommand = CommandId.make(`y3-bot-job-thread:${chatId}`);
        const create = {
          type: "thread.create",
          threadId,
          projectId: project.id,
          title: "Ordinary work",
          createdBy: "user",
          creationSource: "server",
          commandId:
            collision === "matching create receipt"
              ? launchCommand
              : CommandId.make("ordinary-create"),
          modelSelection: BotBridge.toModelSelection(models[0]),
          branch: null,
          worktreePath: null,
          runtimeMode: "full-access",
          interactionMode: "default",
        } as const;
        yield* orchestrator.dispatch(create);
        if (collision === "unrelated receipt") {
          yield* orchestrator.dispatch({
            type: "thread.metadata.update",
            threadId,
            commandId: launchCommand,
            title: "Existing work",
          });
          expect(
            yield* Effect.result(orchestrator.dispatch({ ...create, commandId: launchCommand })),
          ).toMatchObject({
            _tag: "Failure",
            failure: { _tag: "OrchestratorCommandIdConflictError" },
          });
        }
        const credential = yield* mcpSessions.read(home!.threadId);
        const dispatch = bots.coordinatorDispatch(
          {
            threadId: home!.threadId,
            providerSessionId: credential!.providerSessionId,
            providerInstanceId: models[0].providerInstanceId,
          },
          { projectId: project.id, idempotencyKey, text: "Start a new Job" },
        );
        const outcome = yield* Effect.result(dispatch);
        expect(outcome._tag).toBe("Failure");
        expect(
          yield* sql`SELECT 1 FROM y3_bot_owned_threads WHERE thread_id = ${threadId}`,
        ).toEqual([]);
        expect(yield* sql`SELECT 1 FROM y3_bot_chats WHERE thread_id = ${threadId}`).toEqual([]);
        yield* expectCode(
          bots.deleteChat({
            botId: bot.id,
            chatId,
            impactVersion: "not-a-preview",
            clientRequestId: idempotencyKey,
          }),
          "not_found",
        );
        expect(yield* orchestrator.getThreadShell(threadId)).toMatchObject({
          projectId: project.id,
        });
      }).pipe(Effect.provide(runtime.layer));
    }).pipe(Effect.provide(node)),
);

it.effect(
  "coordinates two authorized projects and keeps cancelled and archived sources out of Home after restart",
  () =>
    Effect.gen(function* () {
      const config = yield* makeConfig;
      const turns: McpToolkitSupport.ScriptedStartedTurn[] = [];
      const runtime = harness(config, {
        adapters: [
          scripted(0, config.baseDir, turns, ({ providerTurnId }) =>
            Effect.gen(function* () {
              const { turn, events } = turns.find(
                ({ turn }) => `provider-turn:${turn.attemptId}` === providerTurnId,
              )!;
              yield* Queue.offer(events, {
                type: "turn.terminal",
                driver: turn.providerThread.driver,
                providerThreadId: turn.providerThread.id,
                providerTurnId,
                runOrdinal: turn.runOrdinal,
                status: "interrupted",
                failure: null,
                threadDisposition: "reusable",
              });
            }),
          ),
        ],
      });
      const before = yield* Effect.gen(function* () {
        const bots = yield* getBots;
        const identity = yield* ServerEnvironment.ServerEnvironmentIdentity;
        const threads = yield* ThreadManagementService.ThreadManagementService;
        const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
        const eventSink = yield* EventSink.EventSinkV2;
        const mcpSessions = yield* McpProviderSessions.McpProviderSessions;
        const server = yield* McpServer.McpServer;
        const hostId = yield* identity.getEnvironmentId;
        const first = yield* initGitProject("coord-alpha");
        const second = yield* initGitProject("coord-beta");
        const other = yield* initGitProject("coord-unauthorized");
        const {
          bot,
          chats: [home],
        } = yield* bots.create({
          ...botInput(hostId),
          permissionCeiling: "approval-required",
          authorizedProjectIds: [first.id, second.id],
        });
        yield* threads.dispatch(nativeMessage(home!.threadId, "home-coordinate"));
        yield* worker.drain();
        const credential = yield* mcpSessions.read(home!.threadId);
        expect(credential).toBeDefined();
        const caller = {
          threadId: home!.threadId,
          providerSessionId: credential!.providerSessionId,
          providerInstanceId: models[0].providerInstanceId,
        };
        const invoke = coordinatorTool(server, hostId, caller);
        expect((yield* invoke("y3_bot_list_projects")).structuredContent).toMatchObject({
          projects: [
            { projectId: first.id, workspace: first.workspaceRoot },
            { projectId: second.id, workspace: second.workspaceRoot },
          ],
        });
        const input = {
          projectId: first.id,
          text: "Inspect the release checklist",
          title: "Release check",
          idempotencyKey: BotClientRequestId.make("job-alpha"),
        };
        yield* expectCode(
          bots.coordinatorDispatch(caller, { ...input, projectId: other.id }),
          "forbidden",
        );
        yield* expectCode(bots.coordinatorListJobs({ ...caller, subagent: true }), "forbidden");
        yield* expectCode(bots.coordinatorListJobs({ ...caller, authorityEpoch: 99 }), "forbidden");
        yield* expectCode(
          bots.coordinatorListJobs({ ...caller, providerInstanceId: models[1].providerInstanceId }),
          "forbidden",
        );
        const secondInput = {
          ...input,
          projectId: second.id,
          idempotencyKey: BotClientRequestId.make("job-beta"),
        };
        const sql = yield* SqlClient.SqlClient;
        yield* sql`CREATE TRIGGER interrupt_coordinator_chat BEFORE INSERT ON y3_bot_chats
          WHEN NEW.kind = 'job' BEGIN SELECT RAISE(ABORT, 'interrupted Job Chat insertion'); END`;
        yield* expectCode(bots.coordinatorDispatch(caller, secondInput), "internal");
        yield* sql`DROP TRIGGER interrupt_coordinator_chat`;
        const [provisioned] = yield* sql<{ threadId: ThreadId }>`
          SELECT thread_id AS threadId FROM y3_bot_owned_threads
          WHERE launch_bot_id = ${bot.id} AND launch_command_id LIKE 'y3-bot-job-thread:coordinator-%'`;
        expect(provisioned?.threadId).toBeDefined();
        expect((yield* bots.get({ botId: bot.id })).chats).toMatchObject([{ id: home!.id }]);
        const dispatched = yield* Effect.all(
          [invoke("y3_bot_start_job", input), invoke("y3_bot_start_job", secondInput)],
          { concurrency: 2 },
        );
        const [left, right] = yield* Effect.forEach([input, secondInput], (args) =>
          bots.coordinatorDispatch(caller, args),
        );
        expect(dispatched.map((result) => result.structuredContent)).toEqual([left, right]);
        expect(runtime.dispatches).toHaveLength(2);
        expect(left!.chatId).not.toBe(right!.chatId);
        expect(right!.threadId).toBe(provisioned!.threadId);
        expect((yield* invoke("y3_bot_list_jobs")).structuredContent).toMatchObject({
          jobs: expect.arrayContaining([
            expect.objectContaining({
              id: left!.chatId,
              projectId: first.id,
              runStatus: "running",
            }),
            expect.objectContaining({
              id: right!.chatId,
              projectId: second.id,
              runStatus: "running",
            }),
          ]),
        });
        yield* worker.drain();
        const leftCredential = yield* mcpSessions.read(left!.threadId);
        yield* expectCode(
          bots.coordinatorListProjects({
            ...caller,
            threadId: left!.threadId,
            providerSessionId: leftCredential?.providerSessionId ?? "unconfigured",
          }),
          "forbidden",
        );
        const ordinary = yield* launchOrdinaryThread("not-a-coordinator");
        yield* expectCode(
          bots.coordinatorListJobs({ ...caller, threadId: ordinary.threadId }),
          "forbidden",
        );
        const l = turns.find((entry) => entry.turn.threadId === left!.threadId)!;
        const r = turns.find((entry) => entry.turn.threadId === right!.threadId)!;
        const position = yield* eventSink.latestSequence({ threadId: left!.threadId });
        const requestId = yield* emitRequest(
          l,
          "command",
          l.turn.providerThread.providerSessionId!,
        );
        yield* waitFor(
          left!.threadId,
          position,
          (event) => event.type === "runtime-request.updated" && event.payload.id === requestId,
        );
        yield* runtime.tick;
        expect(
          (yield* invoke("y3_bot_get_job_status", { chatId: left!.chatId })).structuredContent,
        ).toMatchObject({
          runStatus: "needs_you",
          pendingRequests: [{ id: requestId }],
        });
        const questionId = yield* emitRequest(
          l,
          "user_input",
          l.turn.providerThread.providerSessionId!,
        );
        yield* waitFor(
          left!.threadId,
          position,
          (event) => event.type === "runtime-request.updated" && event.payload.id === questionId,
        );
        yield* runtime.tick;
        expect(
          (yield* bots.get({ botId: bot.id })).jobSessions?.find(
            ({ chatId }) => chatId === left!.chatId,
          )?.pendingRequestCount,
        ).toBe(2);
        const send = (
          chatId: BotChatId,
          key: string,
          text = "Follow up without approving anything",
        ) =>
          invoke("y3_bot_send_job_message", {
            chatId,
            text,
            idempotencyKey: BotClientRequestId.make(key),
          });
        const followUp = yield* send(left!.chatId, "follow-up-alpha");
        expect(followUp.structuredContent).toMatchObject({
          chatId: left!.chatId,
          status: "queued",
        });
        expect((yield* send(left!.chatId, "follow-up-alpha")).structuredContent).toEqual(
          followUp.structuredContent,
        );
        expectCoordinatorRefusal(
          yield* send(left!.chatId, "follow-up-alpha", "Different instruction"),
          "idempotency_conflict",
        );
        expect(
          (yield* invoke("y3_bot_get_job_status", { chatId: left!.chatId })).structuredContent,
        ).toMatchObject({
          runStatus: "needs_you",
          pendingRequests: expect.arrayContaining(
            [{ id: requestId }, { id: questionId }].map((shape) => expect.objectContaining(shape)),
          ),
        });
        const endPosition = yield* eventSink.latestSequence();
        yield* finishTurn(l, "Checklist looks good");
        yield* Queue.offer(r.events, {
          type: "turn.terminal",
          status: "failed",
          driver: r.turn.providerThread.driver,
          providerThreadId: r.turn.providerThread.id,
          providerTurnId: ProviderTurnId.make(`provider-turn:${r.turn.attemptId}`),
          runOrdinal: r.turn.runOrdinal,
          threadDisposition: "reusable",
          failureItemOrdinal: 1,
          failure: {
            class: "provider_error",
            code: null,
            retryable: false,
            message: "Job failed in fixture",
          },
        });
        yield* waitFor(
          left!.threadId,
          endPosition,
          (event) => event.type === "run.updated" && event.payload.status === "completed",
        );
        yield* waitFor(
          right!.threadId,
          endPosition,
          (event) => event.type === "run.updated" && event.payload.status === "failed",
        );
        yield* runtime.tick;
        yield* worker.drain();
        yield* runtime.tick;
        yield* worker.drain();
        yield* EffectWorker.runDaemonWithOptions().pipe(Effect.forkScoped);
        expect(
          (yield* invoke("y3_bot_cancel_job", { chatId: left!.chatId })).structuredContent,
        ).toEqual({ chatId: left!.chatId });
        expect(
          (yield* bots.listRuns({ botId: bot.id, chatId: left!.chatId })).items,
        ).toContainEqual(expect.objectContaining({ source: "coordinator", status: "stopped" }));
        const automation = yield* bots.upsertAutomation({
          ...scheduled(bot.id),
          destination: { type: "job_chat", jobChatId: right!.chatId },
        });
        const automationRun = yield* bots.runAutomationNow({
          botId: bot.id,
          automationId: automation.id,
          clientRequestId: BotClientRequestId.make("archive-active-automation"),
        });
        yield* waitFor(
          right!.threadId,
          endPosition,
          (event) => event.type === "provider-turn.updated" && event.payload.status === "running",
        );
        const jobInput = { botId: bot.id, chatId: right!.chatId };
        expect(
          (yield* invoke("y3_bot_archive_job", { chatId: right!.chatId })).structuredContent,
        ).toEqual({ chatId: right!.chatId });
        expect((yield* bots.get({ botId: bot.id })).automations).toContainEqual(
          expect.objectContaining({ id: automation.id, enabled: false, nextRunAt: null }),
        );
        expect(yield* bots.restoreChat(jobInput)).toMatchObject({ status: "active" });
        expect((yield* bots.listRuns(jobInput)).items).toContainEqual(
          expect.objectContaining({ id: automationRun.id, status: "stopped" }),
        );
        expect((yield* bots.get({ botId: bot.id })).automations).toContainEqual(
          expect.objectContaining({ id: automation.id, enabled: false }),
        );
        yield* bots.archiveChat(jobInput);
        yield* bots.revokeProjectAuthorization({ botId: bot.id, projectId: second.id });
        yield* expectCode(bots.restoreChat(jobInput), "forbidden");
        const reports = (yield* bots.get({ botId: bot.id })).homeJobReports;
        expect(reports).toHaveLength(4);
        expect(reports).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              runId: left!.runId,
              eventKind: "needs_you",
              pendingRequestId: requestId,
            }),
            expect.objectContaining({
              runId: left!.runId,
              eventKind: "needs_you",
              pendingRequestId: questionId,
            }),
            expect.objectContaining({
              runId: left!.runId,
              eventKind: "completed",
              summary: "The Job Chat run completed.",
            }),
            expect.objectContaining({
              runId: right!.runId,
              eventKind: "failed",
              summary: "The Job Chat run failed.",
            }),
          ]),
        );
        expect(
          yield* sql`SELECT run_id FROM orchestration_v2_projection_runs WHERE thread_id = ${home!.threadId}`,
        ).toHaveLength(1);
        yield* finishTurn(
          turns.find((entry) => entry.turn.threadId === home!.threadId)!,
          "Jobs dispatched",
        );
        yield* waitFor(
          home!.threadId,
          endPosition,
          (event) => event.type === "run.updated" && event.payload.status === "completed",
        );
        yield* expectCode(bots.coordinatorListJobs(caller), "forbidden");
        const homeRunId = turns.find(({ turn }) => turn.threadId === home!.threadId)!.turn.runId;
        yield* (yield* EffectOutbox.EffectOutboxV2).awaitSettled(
          `effect:checkpoint.capture:${homeRunId}`,
        );
        return { botId: bot.id, homeThreadId: home!.threadId, reports };
      }).pipe(
        Effect.provide(
          McpHttpServer.layerBotToolkit.pipe(
            Layer.provideMerge(McpHttpServer.layerInProcessMcpServer),
            Layer.provide(ToolFailures.layer),
            Layer.provideMerge(runtime.layer),
          ),
        ),
        Effect.scoped,
      );
      const restarted = harness(config);
      yield* Effect.gen(function* () {
        const bots = yield* getBots;
        const sql = yield* SqlClient.SqlClient;
        yield* restarted.tick;
        const detail = yield* bots.get({ botId: before.botId });
        expect(detail.homeJobReports).toEqual(before.reports);
        expect(
          yield* sql`SELECT run_id FROM orchestration_v2_projection_runs WHERE thread_id = ${before.homeThreadId}`,
        ).toHaveLength(1);
        yield* (yield* EffectWorker.OrchestrationEffectWorkerV2).drain();
        yield* TestClock.adjust("2 seconds");
        const jobs = yield* BotJobStore.make;
        const batch = yield* jobs.claimWakeups(detail.bot, DateTime.formatIso(yield* DateTime.now));
        expect(batch).toEqual([]);
        yield* restarted.tick;
        expect(
          yield* sql`SELECT DISTINCT status FROM y3_bot_home_wakeups WHERE bot_id = ${before.botId}`,
        ).toEqual([{ status: "dropped" }]);
        expect(
          yield* sql`SELECT run_id FROM orchestration_v2_projection_runs WHERE thread_id = ${before.homeThreadId}`,
        ).toHaveLength(1);
      }).pipe(Effect.provide(restarted.layer), Effect.scoped);
    }).pipe(Effect.provide(node)),
);

it.effect(
  "reports the latest Job outcome after manual recovery and a later coordinator failure",
  () =>
    Effect.gen(function* () {
      const config = yield* makeConfig;
      const turns: McpToolkitSupport.ScriptedStartedTurn[] = [];
      let rejectDispatch = false;
      let jobModelAvailable = true;
      const runtime = harness(config, {
        adapters: [scripted(0, config.baseDir, turns), scripted(2, config.baseDir, turns)],
        rejectBotDispatch: () => rejectDispatch,
        providerEnabled: (id) => id !== models[2].providerInstanceId || jobModelAvailable,
      });
      yield* Effect.gen(function* () {
        const bots = yield* getBots;
        const identity = yield* ServerEnvironment.ServerEnvironmentIdentity;
        const threads = yield* ThreadManagementService.ThreadManagementService;
        const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
        const sessions = yield* McpProviderSessions.McpProviderSessions;
        const server = yield* McpServer.McpServer;
        const hostId = yield* identity.getEnvironmentId;
        const {
          bot,
          chats: [home],
        } = yield* bots.create({ ...botInput(hostId), permissionCeiling: "approval-required" });
        const job = yield* bots.createChat({
          botId: bot.id,
          title: "Recover a failed Job",
          modelSelection: models[2],
        });
        yield* threads.dispatch(nativeMessage(home!.threadId, "recover-job-origin"));
        yield* worker.drain();
        const credential = (yield* sessions.read(home!.threadId))!;
        const invoke = coordinatorTool(server, hostId, {
          threadId: home!.threadId,
          providerInstanceId: models[0].providerInstanceId,
          providerSessionId: credential.providerSessionId,
        });
        const jobInput = { botId: bot.id, chatId: job.id };
        const sendJob = (key: string) =>
          invoke("y3_bot_send_job_message", {
            chatId: job.id,
            text: "Check the workspace",
            idempotencyKey: key,
          });
        const expectStatus = Effect.fnUntraced(function* (
          status: "failed" | "completed" | "blocked",
          result: "failed" | "completed",
          summary: string,
          blockedReason?: "model_unavailable",
        ) {
          const detail = (yield* bots.get({ botId: bot.id })).jobSessions?.find(
            ({ chatId }) => chatId === job.id,
          );
          expect(detail).toMatchObject({ status, latestResult: { status: result, summary } });
          expect(detail?.blockedReason).toBe(blockedReason);
          expect(
            (yield* invoke("y3_bot_get_job_status", { chatId: job.id })).structuredContent,
          ).toMatchObject({
            job: { taskStatus: status },
            session: detail,
            runStatus: result,
            latestSummary: summary,
          });
        });
        const recoverManually = Effect.fnUntraced(function* (key: string) {
          yield* TestClock.adjust("1 millis");
          yield* bots.sendChatMessage({
            ...jobInput,
            clientRequestId: BotClientRequestId.make(key),
            text: "Retry the workspace check manually",
          });
          yield* worker.drain();
          const started = turns.findLast(({ turn }) => turn.threadId === job.threadId)!;
          yield* finishTurn(started, "Workspace check passed");
          yield* waitFor(
            job.threadId,
            0,
            (event) =>
              event.type === "run.updated" &&
              event.payload.id === started.turn.runId &&
              event.payload.status === "completed",
          );
          yield* worker.drain();
          yield* expectStatus("completed", "completed", "The Job Chat run completed.");
          return started.turn.runId;
        });

        rejectDispatch = true;
        expect((yield* sendJob("initial-coordinator-failure")).structuredContent).toMatchObject({
          status: "failed",
        });
        yield* expectStatus("failed", "failed", "Unable to dispatch the Bot run.");
        rejectDispatch = false;
        const recoveredRunId = yield* recoverManually("first-manual-retry");
        expect((yield* bots.listRuns(jobInput)).items).toHaveLength(1);

        yield* TestClock.adjust("1 millis");
        rejectDispatch = true;
        expect((yield* sendJob("later-coordinator-failure")).structuredContent).toMatchObject({
          status: "failed",
        });
        yield* TestClock.adjust("1 millis");
        yield* bots.renameChat({ ...jobInput, title: "Recovered Job with a later failure" });
        expect(yield* threads.getThreadShell(job.threadId)).toMatchObject({
          title: "Recovered Job with a later failure",
          latestRunId: recoveredRunId,
          status: "completed",
        });
        yield* expectStatus("failed", "failed", "Unable to dispatch the Bot run.");

        yield* TestClock.adjust("1 millis");
        rejectDispatch = false;
        jobModelAvailable = false;
        expect((yield* sendJob("model-unavailable")).structuredContent).toMatchObject({
          status: "failed",
        });
        yield* expectStatus(
          "blocked",
          "failed",
          "The Job Chat model is unavailable.",
          "model_unavailable",
        );
        jobModelAvailable = true;
        yield* recoverManually("second-manual-retry");
      }).pipe(Effect.provide(withCoordinatorTools(runtime)), Effect.scoped);
    }).pipe(Effect.provide(node)),
);

it.effect("reports both pending approvals in one coordinator Worker run exactly once", () =>
  Effect.gen(function* () {
    const config = yield* makeConfig;
    const turns: McpToolkitSupport.ScriptedStartedTurn[] = [];
    const runtime = harness(config, {
      adapters: [scripted(0, config.baseDir, turns), scripted(2, config.baseDir, turns)],
    });
    yield* Effect.gen(function* () {
      const bots = yield* getBots;
      const threads = yield* ThreadManagementService.ThreadManagementService;
      const identity = yield* ServerEnvironment.ServerEnvironmentIdentity;
      const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
      const tracker = yield* WorktreeSetupTracker.WorktreeSetupTracker;
      const project = yield* initGitProject("coordinator-worker-approvals");
      const {
        bot,
        chats: [home],
      } = yield* bots.create({
        ...botInput(yield* identity.getEnvironmentId),
        permissionCeiling: "approval-required",
        authorizedProjectIds: [project.id],
      });
      yield* threads.dispatch(nativeMessage(home!.threadId, "worker-approval-origin"));
      yield* worker.drain();
      const mcp = yield* McpProviderSessions.McpProviderSessions;
      const credential = (yield* mcp.read(home!.threadId))!;
      const job = yield* bots.coordinatorDispatch(
        {
          threadId: home!.threadId,
          providerSessionId: credential.providerSessionId,
          providerInstanceId: models[0].providerInstanceId,
        },
        {
          projectId: project.id,
          title: "Worker approvals",
          text: "Read files",
          idempotencyKey: BotClientRequestId.make("job-worker-approvals"),
        },
      );
      yield* worker.drain();
      const client = yield* RpcTest.makeClient(Y3BotsRpcGroup);
      const child = yield* client[rpc.delegateWorker]({
        botId: bot.id,
        chatId: job.chatId,
        title: "Approval-bound Worker",
        prompt: "Review the checkout",
        modelSelection: models[2],
        clientRequestId: BotClientRequestId.make("worker-with-two-approvals"),
      });
      yield* tracker.awaitWorkspaceRelease(child.workerThreadId!);
      yield* worker.drain();
      const started = turns.find(({ turn }) => turn.threadId === child.workerThreadId)!;
      const requestIds = yield* Effect.forEach(["first", "second"], (suffix) =>
        emitRequest(started, "command", started.turn.providerThread.providerSessionId!, suffix),
      );
      for (const id of requestIds)
        yield* waitFor(
          child.workerThreadId!,
          0,
          (event) => event.type === "runtime-request.updated" && event.payload.id === id,
        );
      yield* runtime.tick;
      yield* runtime.tick;
      const detail = yield* bots.get({ botId: bot.id });
      expect(
        detail.homeJobReports
          ?.filter(({ jobChatId }) => jobChatId === job.chatId)
          .map(({ pendingRequestId }) => pendingRequestId)
          .sort(),
      ).toEqual(requestIds.toSorted());
    }).pipe(Effect.provide(runtime.layer));
  }).pipe(Effect.provide(node)),
);

it.effect(
  "drops pending and claimed wakeups and excludes deleted and revoked sources from a stale batch",
  () =>
    Effect.gen(function* () {
      const config = yield* makeConfig;
      const turns: McpToolkitSupport.ScriptedStartedTurn[] = [];
      const runtime = harness(config, { adapters: [scripted(0, config.baseDir, turns)] });
      yield* Effect.gen(function* () {
        const bots = yield* getBots;
        const identity = yield* ServerEnvironment.ServerEnvironmentIdentity;
        const project = yield* initGitProject("wakeup-revocation");
        const {
          bot,
          chats: [home],
        } = yield* bots.create({
          ...botInput(yield* identity.getEnvironmentId),
          authorizedProjectIds: [project.id],
        });
        const keep = yield* bots.createChat({ botId: bot.id, title: "Allowed Job" });
        const revoked = yield* bots.createChat({
          botId: bot.id,
          title: "Revoked secret title",
          projectId: project.id,
        });
        const deleted = yield* bots.createChat({ botId: bot.id, title: "Deleted secret title" });
        const at = DateTime.formatIso(yield* DateTime.now);
        const jobs = yield* BotJobStore.make;
        const sql = yield* SqlClient.SqlClient;
        const report = (chat: typeof keep, suffix: string) =>
          jobs.report(
            {
              reportId: `${chat.id}-${suffix}`,
              botId: bot.id,
              jobChatId: chat.id,
              jobTitle: chat.title,
              ...(chat.id === revoked.id ? { projectId: project.id } : {}),
              runId: BotRunId.make(`${chat.id}-${suffix}`),
              eventKind: "completed",
              createdAt: at,
              summary: "Untrusted assistant sentinel",
            },
            {
              homeChatId: bot.homeChatId,
              origin: { messageId: MessageId.make("origin"), cycleIndex: 0 },
              eligibleAt: at,
            },
          );
        for (const chat of [keep, revoked, deleted]) yield* report(chat, "claimed");
        const batch = yield* jobs.claimWakeups(bot, at);
        expect(batch).toHaveLength(3);
        for (const chat of [revoked, deleted]) yield* report(chat, "pending");
        yield* bots.revokeProjectAuthorization({ botId: bot.id, projectId: project.id });
        const ids = { botId: bot.id, chatId: deleted.id };
        const preview = yield* bots.previewDeleteChat(ids);
        expect(
          yield* bots.deleteChat({
            ...ids,
            impactVersion: preview.impactVersion,
            clientRequestId: BotClientRequestId.make("delete-source"),
          }),
        ).toMatchObject({ status: "completed" });
        const dropped =
          yield* sql`SELECT status FROM y3_bot_home_wakeups WHERE source_chat_id IN (${deleted.id}, ${revoked.id})`;
        expect(dropped).toEqual(Array.from({ length: 4 }, () => ({ status: "dropped" })));
        // Simulate stale claims written before source invalidation was introduced.
        yield* sql`UPDATE y3_bot_home_wakeups SET status = 'dispatched', command_id = ${batch[0]!.commandId}, message_id = ${batch[0]!.messageId}, summary = 'Untrusted assistant sentinel'
        WHERE id IN (${`${deleted.id}-claimed`}, ${`${revoked.id}-claimed`}, ${`${keep.id}-claimed`})`;
        yield* runtime.tick;
        yield* (yield* EffectWorker.OrchestrationEffectWorkerV2).drain();
        const prompt = turns.find(({ turn }) => turn.threadId === home!.threadId)?.turn.message
          .text;
        expect(prompt).toContain("Allowed Job");
        expect(prompt).not.toContain("Revoked secret title");
        expect(prompt).not.toContain("Deleted secret title");
        expect(prompt).not.toContain("Untrusted assistant sentinel");
        expect(
          yield* sql`SELECT status FROM y3_bot_home_wakeups WHERE source_chat_id IN (${deleted.id}, ${revoked.id})`,
        ).toEqual(dropped);
        const started = turns.find(({ turn }) => turn.threadId === home!.threadId)!;
        yield* finishTurn(started, "Recap complete");
        yield* waitFor(
          home!.threadId,
          0,
          (event) =>
            event.type === "run.updated" &&
            event.payload.id === started.turn.runId &&
            event.payload.status === "completed",
        );
        const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
        yield* worker.drain();
        yield* bots.authorizeProject({ botId: bot.id, projectId: project.id, confirmed: true });
        yield* report(revoked, "revoked-after-acceptance");
        yield* TestClock.adjust("2 seconds");
        yield* runtime.tick;
        expect(
          yield* sql`SELECT status FROM y3_bot_home_wakeups WHERE id = ${`${revoked.id}-revoked-after-acceptance`}`,
        ).toEqual([{ status: "completed" }]);
        const [beforeRevoke] = yield* sql<{
          revision: string;
          generation: number;
        }>`SELECT source_project_authorized_at AS revision,
          source_job_generation AS generation FROM y3_bot_home_wakeups WHERE id = ${`${revoked.id}-revoked-after-acceptance`}`;
        expect(beforeRevoke).toMatchObject({ revision: expect.any(String), generation: 0 });
        yield* bots.revokeProjectAuthorization({ botId: bot.id, projectId: project.id });
        expect(
          yield* sql`SELECT status FROM y3_bot_home_wakeups WHERE id = ${`${revoked.id}-revoked-after-acceptance`}`,
        ).toEqual([{ status: "dropped" }]);
        yield* bots.authorizeProject({ botId: bot.id, projectId: project.id, confirmed: true });
        // A stale accepted row must also fail the provider-delivery snapshot check independently.
        yield* sql`UPDATE y3_bot_home_wakeups SET status = 'completed' WHERE id = ${`${revoked.id}-revoked-after-acceptance`}`;
        yield* worker.drain();
        expect(turns.filter(({ turn }) => turn.threadId === home!.threadId)).toHaveLength(1);
        expect(
          yield* sql`SELECT status, delivered_at FROM y3_bot_home_wakeups WHERE id = ${`${revoked.id}-revoked-after-acceptance`}`,
        ).toEqual([{ status: "dropped", delivered_at: null }]);
      }).pipe(Effect.provide(runtime.layer));
    }).pipe(Effect.provide(node)),
);

it.effect(
  "runs standalone Jobs in parallel and makes the third autonomous Home wakeup read-only",
  () =>
    Effect.gen(function* () {
      const config = yield* makeConfig;
      const turns: McpToolkitSupport.ScriptedStartedTurn[] = [];
      let alternateAvailable = true;
      const runtime = harness(config, {
        adapters: [scripted(0, config.baseDir, turns), scripted(2, config.baseDir, turns)],
        providerEnabled: (id) => id !== models[2].providerInstanceId || alternateAvailable,
      });
      yield* Effect.gen(function* () {
        const bots = yield* getBots;
        const identity = yield* ServerEnvironment.ServerEnvironmentIdentity;
        const threads = yield* ThreadManagementService.ThreadManagementService;
        const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
        const sink = yield* EventSink.EventSinkV2;
        const sessions = yield* McpProviderSessions.McpProviderSessions;
        const bridge = yield* BotBridge.BotExecutionBridge;
        const server = yield* McpServer.McpServer;
        const sql = yield* SqlClient.SqlClient;
        const hostId = yield* identity.getEnvironmentId;
        const {
          bot,
          chats: [home],
        } = yield* bots.create({ ...botInput(hostId), permissionCeiling: "approval-required" });
        const homeId = home!.threadId;
        const invokeFor = (threadId: ThreadId) =>
          sessions.read(threadId).pipe(
            Effect.map((credential) =>
              coordinatorTool(server, hostId, {
                threadId,
                providerSessionId: credential!.providerSessionId,
                providerInstanceId: models[0].providerInstanceId,
              }),
            ),
          );
        const finish = Effect.fnUntraced(function* (threadId: ThreadId, text: string) {
          const started = turns.findLast(({ turn }) => turn.threadId === threadId)!;
          const at = yield* sink.latestSequence({ threadId });
          yield* finishTurn(started, text);
          yield* waitFor(
            threadId,
            at,
            (event) => event.type === "run.updated" && event.payload.status === "completed",
          );
        });
        yield* threads.dispatch(nativeMessage(homeId, "job-cycle-origin"));
        yield* worker.drain();
        const invoke = yield* invokeFor(homeId);
        expect((yield* invoke("y3_bot_list_projects")).structuredContent).toEqual({ projects: [] });
        const start = {
          workspaceMode: "bot_workspace",
          title: "Inspect logs",
          text: "Inspect the workspace logs",
          idempotencyKey: "standalone-one",
        };
        expectCoordinatorRefusal(
          yield* invoke("y3_bot_start_job", {
            ...start,
            workspaceMode: "project",
            projectId: bot.backingProjectId,
          }),
          "project_not_authorized",
        );
        const first = yield* invoke("y3_bot_start_job", start);
        expect(first.structuredContent).toMatchObject({
          status: "running",
          chatId: expect.any(String),
        });
        expectCoordinatorRefusal(
          yield* invoke("y3_bot_start_job", { ...start, title: "Different job" }),
          "idempotency_conflict",
        );
        yield* invoke("y3_bot_start_job", {
          ...start,
          title: "Check files",
          idempotencyKey: "standalone-two",
        });
        yield* worker.drain();
        const summaries = (yield* bots.get({ botId: bot.id })).jobSessions!;
        expect(summaries).toHaveLength(2);
        for (const summary of summaries) {
          expect(summary).toMatchObject({ workspaceMode: "bot_workspace", status: "running" });
          expect(summary).not.toHaveProperty("projectId");
        }
        const [left, right] = summaries;
        expect(turns.map(({ turn }) => turn.threadId)).toEqual(
          expect.arrayContaining([homeId, left!.threadId, right!.threadId]),
        );
        yield* expectCode(
          (yield* RpcTest.makeClient(Y3BotsRpcGroup))[rpc.delegateWorker]({
            botId: bot.id,
            chatId: left!.chatId,
            title: "Invalid worker",
            prompt: "Work in a checkout",
            modelSelection: models[0],
            clientRequestId: BotClientRequestId.make("no-standalone-worker"),
          }),
          "forbidden",
        );
        const fromJob = yield* invokeFor(left!.threadId);
        expect(
          (yield* fromJob("y3_bot_report_job_progress", { summary: "Read the directory listing." }))
            .structuredContent,
        ).toEqual({ chatId: left!.chatId });
        expect(
          (yield* Effect.result(
            fromJob("y3_bot_report_job_progress", { summary: "x".repeat(241) }),
          ))._tag,
        ).toBe("Failure");
        expect(
          (yield* Effect.result(
            invoke("y3_bot_report_job_progress", {
              summary: "Cannot write Job progress from Home",
            }),
          ))._tag,
        ).toBe("Failure");
        const progress = (yield* bots.get({ botId: bot.id })).jobSessions!;
        expect(progress.find(({ chatId }) => chatId === left!.chatId)?.latestProgress?.text).toBe(
          "Read the directory listing.",
        );
        expect(
          progress.find(({ chatId }) => chatId === right!.chatId)?.latestProgress,
        ).toBeUndefined();
        expect(yield* sql`SELECT id FROM y3_bot_home_wakeups`).toHaveLength(0);
        yield* finish(left!.threadId, "Logs read");
        yield* finish(right!.threadId, "Files checked");
        yield* runtime.tick;
        yield* TestClock.adjust("2 seconds");
        yield* runtime.tick;
        expect(yield* sql`SELECT DISTINCT status FROM y3_bot_home_wakeups`).toEqual([
          { status: "pending" },
        ]);
        expect(turns.filter(({ turn }) => turn.threadId === homeId)).toHaveLength(1);
        yield* finish(homeId, "Starting work");
        yield* worker.drain();
        yield* runtime.tick;
        yield* worker.drain();
        for (const cycle of [1, 2, 3]) {
          const homeTurns = turns.filter(({ turn }) => turn.threadId === homeId);
          expect(homeTurns).toHaveLength(cycle + 1);
          if (cycle === 1) {
            const prompt = homeTurns.at(-1)!.turn.message.text;
            expect(prompt).toContain('"milestones":["completed"]');
            expect(prompt).toContain('"pendingRequestCount":0,"workerCount":0');
            expect(prompt).not.toContain("Logs read");
            expect(prompt).not.toContain("Files checked");
            expect(
              (yield* bots.get({ botId: bot.id })).jobSessions?.find(
                ({ chatId }) => chatId === left!.chatId,
              )?.latestResult,
            ).toMatchObject({ summary: "Logs read" });
          }
          expect(
            yield* sql`SELECT COUNT(DISTINCT message_id) AS batches FROM y3_bot_home_wakeups WHERE status = 'completed' AND cycle_index = ${cycle}`,
          ).toEqual([{ batches: 1 }]);
          expect(
            yield* sql`SELECT DISTINCT originating_home_message_id AS origin FROM y3_bot_home_wakeups`,
          ).toEqual([{ origin: "job-cycle-origin" }]);
          const wakeHome = yield* invokeFor(homeId);
          expect((yield* wakeHome("y3_bot_list_jobs")).structuredContent).toMatchObject({
            jobs: expect.any(Array),
          });
          const followup = yield* wakeHome("y3_bot_send_job_message", {
            chatId: left!.chatId,
            text: "Check another log",
            idempotencyKey: `job-cycle-${cycle}`,
          });
          if (cycle === 3) {
            expectCoordinatorRefusal(followup, "read_only_policy");
            expect((yield* bridge.tools(homeId, "approval-required"))?.readOnly).toBe(true);
            const credential = yield* sessions.read(homeId);
            yield* expectCode(
              bots.requestJobHostAccess(
                {
                  threadId: homeId,
                  providerSessionId: credential!.providerSessionId,
                  providerInstanceId: models[0].providerInstanceId,
                },
                {
                  chatId: left!.chatId,
                  reason: "Check host status",
                  taskPrompt: "Read host status",
                  idempotencyKey: BotClientRequestId.make("recap-must-not-request"),
                },
              ),
              "forbidden",
            );
            break;
          }
          expect(followup.structuredContent).toMatchObject({ status: "running" });
          yield* worker.drain();
          yield* finish(left!.threadId, "Follow-up complete");
          yield* finish(homeId, "Follow-up dispatched");
          yield* worker.drain();
          yield* runtime.tick;
          yield* TestClock.adjust("2 seconds");
          yield* runtime.tick;
          yield* worker.drain();
        }
        yield* finish(homeId, "Read-only recap");
        yield* TestClock.adjust("5 seconds");
        yield* runtime.tick;
        yield* worker.drain();
        expect(turns.filter(({ turn }) => turn.threadId === homeId)).toHaveLength(4);
        const blocked = yield* bots.createChat({
          botId: bot.id,
          title: "Alternate model Job",
          modelSelection: models[2],
        });
        yield* threads.dispatch(nativeMessage(homeId, "blocked-job-origin"));
        yield* worker.drain();
        alternateAvailable = false;
        const blockedHome = yield* invokeFor(homeId);
        expect(
          (yield* blockedHome("y3_bot_send_job_message", {
            chatId: blocked.id,
            text: "Run with the alternate model",
            idempotencyKey: "blocked-job",
          })).structuredContent,
        ).toMatchObject({ status: "failed" });
        yield* runtime.tick;
        const detail = yield* bots.get({ botId: bot.id });
        expect(detail.jobSessions?.find(({ chatId }) => chatId === blocked.id)).toMatchObject({
          status: "blocked",
          blockedReason: "model_unavailable",
        });
        expect(
          detail.homeJobReports?.filter(({ jobChatId }) => jobChatId === blocked.id),
        ).toMatchObject([{ eventKind: "failed", blockedReason: "model_unavailable" }]);
        const priorClientDetail = BotDetail.mapFields(
          ({ mcpRuntimeStatus: _mcpRuntimeStatus, ...fields }) => ({
            ...fields,
            homeJobReports: Schema.optionalKey(
              Schema.Array(
                BotHomeJobReport.mapFields(({ blockedReason: _blockedReason, ...report }) => ({
                  ...report,
                  eventKind: Schema.Literals(["completed", "failed", "needs_you"]),
                })),
              ),
            ),
          }),
        );
        const report = detail.homeJobReports!.find(({ jobChatId }) => jobChatId === blocked.id)!;
        expect(
          (yield* Schema.decodeEffect(priorClientDetail)(detail)).homeJobReports,
        ).toContainEqual(
          expect.objectContaining({ reportId: report.reportId, eventKind: "failed" }),
        );
        const stored =
          yield* sql`SELECT * FROM y3_bot_home_job_reports WHERE report_id = ${report.reportId}`;
        expect(stored).toEqual([
          expect.objectContaining({ event_kind: "failed", blocked_reason: "model_unavailable" }),
        ]);
        yield* sql`UPDATE y3_bot_home_job_reports SET event_kind = 'blocked' WHERE report_id = ${report.reportId}`;
        expect((yield* bots.get({ botId: bot.id })).homeJobReports).toContainEqual(report);
        yield* sql`DELETE FROM y3_bot_migrations WHERE version = 22`;
        yield* BotStore.migrate();
        expect(
          yield* sql`SELECT * FROM y3_bot_home_job_reports WHERE report_id = ${report.reportId}`,
        ).toEqual(stored);
        expect(
          yield* sql`SELECT status, event_kind FROM y3_bot_home_wakeups WHERE source_chat_id = ${blocked.id}`,
        ).toEqual([{ status: "pending", event_kind: "blocked" }]);
        const pause = {
          chatId: left!.chatId,
          action: "pause",
          expectedGeneration: 0,
          idempotencyKey: "pause-via-home",
        };
        expect((yield* blockedHome("y3_bot_control_job", pause)).structuredContent).toMatchObject({
          status: "paused",
          controlGeneration: 1,
        });
        expect((yield* blockedHome("y3_bot_control_job", pause)).structuredContent).toMatchObject({
          status: "paused",
          controlGeneration: 1,
        });
        expectCoordinatorRefusal(
          yield* blockedHome("y3_bot_control_job", { ...pause, chatId: right!.chatId }),
          "idempotency_conflict",
        );
        expect(
          (yield* blockedHome("y3_bot_control_job", {
            ...pause,
            action: "resume",
            text: "Resume log review",
            expectedGeneration: 1,
            idempotencyKey: "resume-via-home",
          })).structuredContent,
        ).toMatchObject({ status: "running", controlGeneration: 2 });
      }).pipe(Effect.provide(withCoordinatorTools(runtime)), Effect.scoped);
    }).pipe(Effect.provide(node)),
);

it.effect(
  "fences a paused Job during an unconfirmed drain, recovers on restart, and only resumes explicit work",
  () =>
    Effect.gen(function* () {
      const rawConfig = yield* makeConfig;
      const hostFs = yield* FileSystem.FileSystem;
      yield* hostFs.makeDirectory(rawConfig.worktreesDir, { recursive: true });
      const config = { ...rawConfig, worktreesDir: yield* hostFs.realPath(rawConfig.worktreesDir) };
      const checkout = yield* hostFs.makeTempDirectoryScoped({ prefix: "y3-job-lifecycle-" });
      const turns: McpToolkitSupport.ScriptedStartedTurn[] = [];
      const interrupt = ({ providerTurnId }: ProviderAdapter.ProviderAdapterInterruptInput) =>
        Effect.gen(function* () {
          const { turn, events } = turns.find(
            ({ turn }) => `provider-turn:${turn.attemptId}` === providerTurnId,
          )!;
          yield* Queue.offer(events, {
            type: "turn.terminal",
            driver: turn.providerThread.driver,
            providerThreadId: turn.providerThread.id,
            providerTurnId,
            runOrdinal: turn.runOrdinal,
            status: "interrupted",
            failure: null,
            threadDisposition: "reusable",
          });
        });
      const fenceReached = yield* Deferred.make<void>();
      const releaseFence = yield* Deferred.make<void>();
      let pauseTarget: ThreadId | undefined;
      const delivered: RuntimeRequestId[] = [];
      const main = scripted(0, config.baseDir, turns, interrupt);
      const runtime = harness(config, {
        onMcpThreadRevoked: (threadId) =>
          threadId === pauseTarget
            ? Deferred.succeed(fenceReached, undefined).pipe(
                Effect.andThen(Deferred.await(releaseFence)),
              )
            : Effect.void,
        adapters: [
          {
            ...main,
            openSession: (input) =>
              main.openSession(input).pipe(
                Effect.map((session) => ({
                  ...session,
                  respondToRuntimeRequest: (response) =>
                    Effect.sync(() => {
                      delivered.push(response.requestId);
                    }),
                })),
              ),
          },
          scripted(2, config.baseDir, turns, interrupt),
        ],
      });
      const before = yield* Effect.gen(function* () {
        const bots = yield* getBots;
        const identity = yield* ServerEnvironment.ServerEnvironmentIdentity;
        const threads = yield* ThreadManagementService.ThreadManagementService;
        const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
        const tracker = yield* WorktreeSetupTracker.WorktreeSetupTracker;
        const bridge = yield* BotBridge.BotExecutionBridge;
        const fs = yield* FileSystem.FileSystem;
        const sql = yield* SqlClient.SqlClient;
        const project = yield* initGitProject("job-cleanup-lifecycle", checkout);
        const { bot } = yield* bots.create({
          ...botInput(yield* identity.getEnvironmentId),
          permissionCeiling: "approval-required",
          authorizedProjectIds: [project.id],
        });
        const job = yield* bots.createChat({
          botId: bot.id,
          title: "Job Lifecycle",
          projectId: project.id,
        });
        const input = { botId: bot.id, chatId: job.id };
        const delegation = {
          ...input,
          title: "Clean worker",
          prompt: "Read the workspace",
          modelSelection: models[2],
          clientRequestId: BotClientRequestId.make("job-cleanup-worker"),
        };
        yield* threads.dispatch(nativeMessage(job.threadId, "job-before-pause"));
        yield* worker.drain();
        const rpcClient = yield* RpcTest.makeClient(Y3BotsRpcGroup);
        const delegated = yield* rpcClient[rpc.delegateWorker](delegation);
        yield* tracker.awaitWorkspaceRelease(delegated.workerThreadId!);
        yield* worker.drain();
        const workerThread = delegated.workerThreadId!;
        const worktree = (yield* threads.getThreadShell(workerThread))!.worktreePath!;
        expect(yield* fs.exists(worktree)).toBe(true);
        const parentTurn = turns.find(({ turn }) => turn.threadId === job.threadId)!;
        const requestId = yield* emitRequest(
          parentTurn,
          "command",
          parentTurn.turn.providerThread.providerSessionId!,
        );
        yield* waitFor(
          job.threadId,
          0,
          (event) => event.type === "runtime-request.updated" && event.payload.id === requestId,
        );
        const questionId = yield* emitRequest(
          parentTurn,
          "user_input",
          parentTurn.turn.providerThread.providerSessionId!,
        );
        yield* waitFor(
          job.threadId,
          0,
          (event) => event.type === "runtime-request.updated" && event.payload.id === questionId,
        );
        const outbox = yield* EffectOutbox.EffectOutboxV2;
        const permissionEpoch = yield* bridge.permissionEpoch(job.threadId);
        const responses = [
          {
            commandId: CommandId.make("queued-approval-before-fence"),
            requestId,
            decision: "accept" as const,
          },
          {
            commandId: CommandId.make("queued-answer-before-fence"),
            requestId: questionId,
            answers: { answer: "Private answer" },
          },
        ];
        const responseEffects: string[] = [];
        for (const response of responses) {
          yield* threads.dispatch(
            ThreadManagementService.withCreationProvenance(
              {
                type: "runtime-request.respond",
                threadId: job.threadId,
                ...response,
              },
              { createdBy: "user", creationSource: "web" },
            ),
          );
          const pending = yield* outbox.listByCommandId(response.commandId);
          expect(pending).toMatchObject([
            {
              status: "pending",
              request: { botAuthority: { chatId: job.id, generation: 0, permissionEpoch } },
            },
          ]);
          responseEffects.push(pending[0]!.id);
        }
        yield* threads.dispatch(nativeMessage(job.threadId, "queued-before-pause"));
        yield* sql`CREATE TRIGGER interrupt_drain_confirmation BEFORE DELETE ON y3_bot_owned_worktrees
        BEGIN SELECT RAISE(ABORT, 'unconfirmed drain'); END`;
        pauseTarget = job.threadId;
        const paused = yield* bots
          .pauseJob({ ...input, expectedGeneration: 0 })
          .pipe(Effect.forkScoped);
        yield* Deferred.await(fenceReached);
        yield* Effect.gen(function* () {
          const requests = yield* RuntimeRequestService.RuntimeRequestServiceV2;
          for (const response of responses)
            yield* requests.respond({
              ...response,
              threadId: job.threadId,
              providerSessionId: parentTurn.turn.providerThread.providerSessionId!,
              botAuthority: { chatId: job.id, generation: 0, permissionEpoch },
            });
        }).pipe(Effect.provide(RuntimeRequestService.layer));
        expect(delivered).toEqual([]);
        pauseTarget = undefined;
        yield* Deferred.succeed(releaseFence, undefined);
        yield* Effect.forEach(responseEffects, outbox.awaitSettled);
        yield* EffectWorker.runDaemonWithOptions().pipe(Effect.forkScoped);
        expect(yield* Fiber.join(paused)).toMatchObject({
          status: "blocked",
          blockedReason: "teardown_unconfirmed",
          controlGeneration: 1,
          controlState: "paused",
        });
        for (const { commandId } of responses)
          expect(yield* outbox.listByCommandId(commandId)).toMatchObject([{ status: "cancelled" }]);
        expect(yield* bridge.permissionEpoch(job.threadId)).toBe(permissionEpoch + 1);
        yield* expectCode(
          bridge.beforeDispatch(nativeMessage(job.threadId, "fenced-while-draining")),
          "invalid_transition",
        );
        yield* expectCode(
          bridge.beforeDispatch(
            ThreadManagementService.withCreationProvenance(
              {
                type: "runtime-request.respond",
                threadId: job.threadId,
                commandId: CommandId.make("fenced-approval"),
                requestId,
                decision: "accept",
              },
              { createdBy: "user", creationSource: "web" },
            ),
          ),
          "invalid_transition",
        );
        yield* expectCode(rpcClient[rpc.delegateWorker](delegation), "invalid_transition");
        yield* expectCode(
          bots.resumeJob({ ...input, text: "Do not begin before teardown" }),
          "invalid_transition",
        );
        expect(yield* fs.exists(worktree)).toBe(false);
        expect(
          yield* sql`SELECT status FROM orchestration_v2_projection_provider_sessions WHERE status <> 'stopped'`,
        ).toEqual([]);
        expect(
          yield* sql`SELECT status FROM orchestration_v2_projection_runs WHERE thread_id = ${job.threadId} AND status IN ('queued', 'preparing', 'starting', 'running', 'waiting')`,
        ).toEqual([]);
        expect((yield* bots.archiveChat(input)).status).toBe("archived");
        expect((yield* bots.get({ botId: bot.id })).jobSessions).toMatchObject([
          { drainPending: true, controlState: "paused", controlGeneration: 2 },
        ]);
        yield* expectCode(bots.reopenJob(input), "invalid_transition");
        yield* sql`DROP TRIGGER interrupt_drain_confirmation`;
        return { ...input, threadId: job.threadId };
      }).pipe(Effect.provide(runtime.layer), Effect.scoped);
      const restarted = harness(config, {
        adapters: [scripted(0, config.baseDir, turns, interrupt)],
      });
      yield* Effect.gen(function* () {
        const bots = yield* getBots;
        const rpcClient = yield* RpcTest.makeClient(Y3BotsRpcGroup);
        const bridge = yield* BotBridge.BotExecutionBridge;
        const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
        const sql = yield* SqlClient.SqlClient;
        const input = { botId: before.botId, chatId: before.chatId };
        yield* worker.drain();
        yield* restarted.tick;
        expect((yield* bots.get({ botId: input.botId })).jobSessions).toMatchObject([
          { status: "archived", drainPending: false, controlGeneration: 2, activeWorkerCount: 0 },
        ]);
        yield* expectCode(
          bridge.beforeDispatch(nativeMessage(before.threadId, "paused-native-send")),
          "invalid_transition",
        );
        expect(yield* rpcClient[rpc.reopenJob](input)).toMatchObject({
          status: "idle",
          controlGeneration: 3,
        });
        expect(yield* rpcClient[rpc.pauseJob](input)).toMatchObject({
          status: "paused",
          controlGeneration: 4,
        });
        const resume = {
          ...input,
          text: "Only run this explicit resume instruction",
          expectedGeneration: 4,
          idempotencyKey: BotClientRequestId.make("explicit-resume"),
        };
        expect(yield* rpcClient[rpc.resumeJob](resume)).toMatchObject({
          status: "running",
          controlState: "open",
          controlGeneration: 5,
        });
        expect(yield* rpcClient[rpc.resumeJob](resume)).toMatchObject({ controlGeneration: 5 });
        yield* expectCode(
          rpcClient[rpc.resumeJob]({ ...resume, text: "Different instruction" }),
          "conflict",
        );
        yield* worker.drain();
        expect(
          turns.findLast(({ turn }) => turn.threadId === before.threadId)?.turn.message.text,
        ).toContain(resume.text);
        yield* EffectWorker.runDaemonWithOptions().pipe(Effect.forkScoped);
        expect(yield* rpcClient[rpc.cancelJob]({ ...input, expectedGeneration: 5 })).toMatchObject({
          status: "cancelled",
          controlGeneration: 6,
        });
        yield* expectCode(
          bridge.beforeDispatch(nativeMessage(before.threadId, "cancelled-native-send")),
          "invalid_transition",
        );
        expect(yield* rpcClient[rpc.reopenJob]({ ...input, expectedGeneration: 6 })).toMatchObject({
          status: "idle",
          controlGeneration: 7,
        });
        expect(yield* bots.archiveChat(input)).toMatchObject({ status: "archived" });
        expect(yield* rpcClient[rpc.reopenJob]({ ...input, expectedGeneration: 8 })).toMatchObject({
          status: "idle",
          controlGeneration: 9,
        });
        expect((yield* bots.listRuns(input)).items).toMatchObject([{ status: "stopped" }]);
        expect(yield* sql`SELECT id FROM y3_bot_home_wakeups`).toEqual([]);
      }).pipe(Effect.provide(restarted.layer), Effect.scoped);
    }).pipe(Effect.provide(node)),
);

it.effect("keeps a Job Chat deletion completed when post-commit index publication fails", () =>
  Effect.gen(function* () {
    const config = yield* makeConfig;
    const { request, report } = yield* Effect.gen(function* () {
      const bots = yield* getBots;
      const sql = yield* SqlClient.SqlClient;
      const identity = yield* ServerEnvironment.ServerEnvironmentIdentity;
      const {
        bot,
        chats: [home],
      } = yield* bots.create(botInput(yield* identity.getEnvironmentId));
      const job = yield* bots.createChat({ botId: bot.id, title: "Job with a publication fault" });
      const ids = { botId: bot.id, chatId: job.id };
      const preview = yield* bots.previewDeleteChat(ids);
      const request = {
        ...ids,
        impactVersion: preview.impactVersion,
        clientRequestId: BotClientRequestId.make("final-publish-failure"),
      };
      const [original] = yield* sql<{
        model: string;
      }>`SELECT frozen_model_selection AS model FROM y3_bot_chats WHERE id = ${home!.id}`;
      yield* sql`CREATE TRIGGER fail_deleted_job_publication AFTER UPDATE OF status ON y3_bot_chat_deletion_jobs
        WHEN NEW.status = 'completed' BEGIN
          UPDATE y3_bot_chats SET frozen_model_selection = 'null' WHERE bot_id = NEW.bot_id AND kind = 'home';
        END`;
      yield* EffectWorker.runDaemonWithOptions().pipe(Effect.forkScoped);
      const report = yield* bots.deleteChat(request);
      expect(report.status).toBe("completed");
      expect(yield* bots.getChatDeletionReport(ids)).toEqual(report);
      yield* expectCode(bots.list(), "internal");
      expect(yield* bots.deleteChat(request)).toEqual(report);
      yield* sql`UPDATE y3_bot_chats SET frozen_model_selection = ${original!.model} WHERE id = ${home!.id}`;
      return { request, report };
    }).pipe(Effect.provide(harness(config).layer), Effect.scoped);
    yield* Effect.gen(function* () {
      const bots = yield* getBots;
      expect(yield* bots.getChatDeletionReport(request)).toEqual(report);
      expect(yield* bots.deleteChat(request)).toEqual(report);
    }).pipe(Effect.provide(harness(config, { active: true }).layer), Effect.scoped);
  }).pipe(Effect.provide(node)),
);

it.effect(
  "fences Job Chat deletion, recovers after interruption, and keeps sibling and Home threads",
  () =>
    Effect.gen(function* () {
      const config = yield* makeConfig;
      const before = yield* Effect.gen(function* () {
        const bots = yield* getBots;
        const sql = yield* SqlClient.SqlClient;
        const identity = yield* ServerEnvironment.ServerEnvironmentIdentity;
        const { threadId: assignedThreadId } = yield* launchOrdinaryThread("job-delete-assigned");
        const {
          bot,
          chats: [home],
        } = yield* bots.create({
          ...botInput(yield* identity.getEnvironmentId),
          authorizedProjectIds: [ProjectId.make("job-delete-assigned")],
        });
        const eligible = yield* bots.listEligibleBotsForProject({ threadId: assignedThreadId });
        const assigned = yield* bots.assignThread({
          botId: bot.id,
          threadId: assignedThreadId,
          clientRequestId: BotClientRequestId.make("job-delete-assign-peer"),
          expectedAuthorityEpoch: 0,
          expectedConfirmationVersion: eligible.eligibleBots[0]!.confirmationVersion,
        });
        const sibling = yield* bots.createChat({ botId: bot.id, title: "Sibling" });
        const job = yield* bots.createChat({ botId: bot.id, title: "Delete this Job Chat" });
        const input = { botId: bot.id, chatId: job.id };
        const automation = yield* bots.upsertAutomation({
          ...scheduled(bot.id),
          destination: { type: "job_chat", jobChatId: job.id },
        });
        const homeInput = { ...input, chatId: home!.id };
        const clientRequestId = BotClientRequestId.make("delete-job-after-confirmation");
        const homePreview = yield* bots.previewDeleteChat(homeInput);
        expect(homePreview.disposition).toBe("home_protected");
        yield* expectCode(
          bots.renameChat({ ...homeInput, title: "Not Home" }),
          "invalid_transition",
        );
        yield* expectCode(bots.archiveChat(homeInput), "invalid_transition");
        yield* expectCode(bots.restoreChat(homeInput), "invalid_transition");
        yield* expectCode(
          bots.deleteChat({
            ...homeInput,
            clientRequestId,
            impactVersion: homePreview.impactVersion,
          }),
          "invalid_transition",
        );
        const stale = yield* bots.previewDeleteChat(input);
        const creator = yield* RpcTest.makeClient(Y3BotsRpcGroup);
        const peer = yield* RpcTest.makeClient(Y3BotsRpcGroup);
        yield* creator[rpc.renameChat]({ ...input, title: "  Rename the   job  " });
        for (const client of [creator, peer]) {
          expect((yield* client[rpc.get]({ botId: bot.id })).chats).toContainEqual(
            expect.objectContaining({ id: job.id, title: "Rename the job" }),
          );
        }
        const projection = yield* ProjectionStore.ProjectionStoreV2;
        expect(yield* projection.getThread(job.threadId)).toMatchObject({ titleRenamed: true });
        yield* bots.archiveChat(input);
        yield* expectCode(
          bots.sendChatMessage({ ...input, clientRequestId, text: "Don't start" }),
          "invalid_transition",
        );
        yield* bots.restoreChat(input);
        yield* expectCode(
          bots.deleteChat({ ...input, clientRequestId, impactVersion: stale.impactVersion }),
          "impact_changed",
        );
        const confirmation = yield* bots.previewDeleteChat(input);
        yield* sql`CREATE TRIGGER interrupt_chat_deletion BEFORE DELETE ON y3_bot_chats
        BEGIN SELECT RAISE(ABORT, 'interrupted Job Chat cleanup'); END`;
        const deleting = { ...input, clientRequestId, impactVersion: confirmation.impactVersion };
        yield* EffectWorker.runDaemonWithOptions().pipe(Effect.forkScoped);
        const failed = yield* bots.deleteChat(deleting);
        expect(failed).toMatchObject({
          status: "failed",
          completedSteps: expect.arrayContaining(["fenced", "threads_deleted"]),
        });
        yield* expectCode(bots.restoreChat(input), "deleted");
        yield* sql`DROP TRIGGER interrupt_chat_deletion`;
        return {
          deleting,
          failed,
          sibling,
          home: home!,
          job,
          automation,
          assigned,
          assignedThreadId,
        };
      }).pipe(Effect.provide(harness(config).layer), Effect.scoped);
      yield* Effect.gen(function* () {
        const bots = yield* getBots;
        const threads = yield* ThreadManagementService.ThreadManagementService;
        const input = {
          botId: before.deleting.botId,
          chatId: before.deleting.chatId,
          deletionId: before.failed.deletionId,
        };
        yield* bots.subscribeIndex.pipe(
          Stream.filterEffect(() =>
            bots
              .getChatDeletionReport(input)
              .pipe(Effect.map((report) => report?.status === "completed")),
          ),
          Stream.runHead,
        );
        const final = yield* bots.getChatDeletionReport(input);
        expect(final).toMatchObject({
          status: "completed",
          completedSteps: expect.arrayContaining(["chat_deleted"]),
        });
        expect(yield* bots.deleteChat(before.deleting)).toEqual(final);
        yield* expectCode(
          bots.deleteChat({
            ...before.deleting,
            clientRequestId: BotClientRequestId.make("new-delete"),
          }),
          "conflict",
        );
        expect((yield* bots.get({ botId: input.botId })).automations).toContainEqual(
          expect.objectContaining({
            id: before.automation.id,
            destination: { type: "job_chat" },
            needsRetarget: true,
            enabled: false,
          }),
        );
        expect(
          new Set((yield* bots.get({ botId: input.botId })).chats.map(({ id }) => id)),
        ).toEqual(new Set([before.home.id, before.sibling.id, before.assigned.assignment!.chatId]));
        expect(yield* threads.getThreadShell(before.assignedThreadId)).toMatchObject({
          projectId: ProjectId.make("job-delete-assigned"),
          authorityEpoch: before.assigned.authorityEpoch,
        });
        expect(yield* threads.getThreadShell(before.job.threadId)).toBeNull();
        expect(yield* threads.getThreadShell(before.sibling.threadId)).not.toBeNull();
        expect(yield* threads.getThreadShell(before.home.threadId)).not.toBeNull();
      }).pipe(Effect.provide(harness(config, { active: true }).layer), Effect.scoped);
    }).pipe(Effect.provide(node)),
);

it.effect.each([false, true])(
  "preserves scheduled worktree turns and native approvals with botsEnabled=%s",
  (botsEnabled) =>
    Effect.gen(function* () {
      yield* TestClock.setTime(Date.parse("2026-08-03T00:59:00Z"));
      const config = yield* makeConfig;
      const turns: McpToolkitSupport.ScriptedStartedTurn[] = [];
      const responses: ProviderAdapter.ProviderAdapterRuntimeRequestResponseInput[] = [];
      const base = scripted(0, config.baseDir, turns);
      const adapter = {
        ...base,
        openSession: (input: ProviderAdapter.ProviderAdapterOpenSessionInput) =>
          base.openSession(input).pipe(
            Effect.map((session) => ({
              ...session,
              respondToRuntimeRequest: (
                response: ProviderAdapter.ProviderAdapterRuntimeRequestResponseInput,
              ) =>
                Effect.sync(() => {
                  responses.push(response);
                }),
            })),
          ),
      };
      const runtime = harness({ ...config, botsEnabled }, { adapters: [adapter] });
      yield* Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const launch = yield* ThreadLaunchService.ThreadLaunchService;
        const scheduler = yield* ScheduledTaskService.ScheduledTaskService;
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
        const project = yield* initGitProject();
        const modelSelection = BotBridge.toModelSelection(models[0]);
        const tracker = yield* WorktreeSetupTracker.WorktreeSetupTracker;
        const { threadId } = yield* launch.launch({
          commandId: CommandId.make("ordinary-worktree"),
          threadId: ThreadId.make("y3-bot-worker-ordinary-worktree"),
          projectId: project.id,
          title: "Ordinary worktree",
          modelSelection,
          runtimeMode: "approval-required",
          interactionMode: "default",
          workspaceStrategy: {
            type: "worktree",
            baseRef: "main",
            branch: "ordinary-test",
            startFromOrigin: false,
          },
          createdBy: "user",
          creationSource: "web",
        });
        yield* tracker.awaitWorkspaceRelease(threadId);
        const checkout = (yield* orchestrator.getThreadShell(threadId))?.worktreePath;
        expect(checkout).toBeDefined();
        expect(checkout).not.toBeNull();
        expect(checkout).not.toBe(project.workspaceRoot);
        expect(yield* fs.readFileString(path.join(checkout!, "README.md"))).toBe(
          "Initial Git fixture\n",
        );
        const { task } = yield* scheduler.upsert({
          id: ScheduledTaskId.make("ordinary-schedule"),
          projectId: project.id,
          threadId,
          title: "Ordinary schedule",
          prompt: "Report from this checkout",
          enabled: true,
          schedule: { type: "once", runAt: "2026-08-03T01:00:00.000Z" },
          workspaceStrategy: { type: "root" },
          modelSelection,
          runtimeMode: "approval-required",
          interactionMode: "default",
        });
        const cursor = yield* orchestrator.getThreadEventSequence(threadId);
        yield* TestClock.adjust("1 minute");
        yield* runtime.tickSource("scheduled-tasks");
        yield* waitFor(threadId, cursor, (event) => event.type === "run.created");
        const records = yield* orchestrator.getThreadRecords(threadId, ["runs", "messages"]);
        const scheduledMessage = records.messages.find(
          ({ scheduledTaskId }) => scheduledTaskId === task.id,
        );
        expect(scheduledMessage?.text).toBe(task.prompt);
        const scheduledRun = records.runs.find(
          ({ userMessageId }) => userMessageId === scheduledMessage?.id,
        );
        expect(scheduledRun).toBeDefined();
        if (scheduledRun?.status === "queued") {
          yield* orchestrator.dispatch({
            type: "queued-run.start",
            commandId: CommandId.make("ordinary-start-queued"),
            threadId,
            runId: scheduledRun.id,
          });
        }
        yield* worker.drain();
        expect(turns).toHaveLength(1);
        const [started] = turns;
        expect(started?.turn.message).toMatchObject({
          text: expect.stringContaining(task.prompt),
          scheduledTaskId: task.id,
        });
        expect(started?.turn.runtimePolicy.cwd).toBe(checkout);
        const providerSessionId = started?.turn.providerThread.providerSessionId;
        expect(providerSessionId).not.toBeNull();
        const approval = yield* emitRequest(started!, "command", providerSessionId!);
        yield* waitFor(
          threadId,
          cursor,
          (event) => event.type === "runtime-request.updated" && event.payload.id === approval,
        );
        yield* orchestrator.dispatch({
          type: "runtime-request.respond",
          commandId: CommandId.make("ordinary-approval"),
          threadId,
          requestId: approval,
          decision: "accept",
        });
        yield* worker.drain();
        expect(responses).toHaveLength(1);
        yield* finishTurn(started!, "Ordinary answer");
        yield* waitFor(
          threadId,
          cursor,
          (event) => event.type === "run.updated" && event.payload.status === "completed",
        );
        expect(yield* fs.exists(path.join(config.baseDir, "bots"))).toBe(false);
      }).pipe(Effect.provide(runtime.layer));
    }).pipe(Effect.provide(node)),
);

it.effect("locks Bot memory before starting proposal confirmation and deletion transactions", () =>
  Effect.gen(function* () {
    const config = yield* makeConfig;
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    let beforeRead = Effect.void;
    const runtime = harness(config, {
      fileSystem: {
        ...fs,
        open: (file, options) =>
          (path.basename(file) === "SOUL.md" && options?.flag === "r"
            ? beforeRead
            : Effect.void
          ).pipe(Effect.andThen(fs.open(file, options))),
      },
    });
    yield* Effect.gen(function* () {
      const bots = yield* getBots;
      const bridge = yield* BotBridge.BotExecutionBridge;
      const identity = yield* ServerEnvironment.ServerEnvironmentIdentity;
      const hostId = yield* identity.getEnvironmentId;
      const {
        bot,
        chats: [home],
      } = yield* bots.create(botInput(hostId));
      if (!home) throw new Error("Expected the existing Bot's home chat");
      const proposals = yield* BotProposalStore.make;
      const proposalId = BotCreateProposalId.make("concurrent-confirmation");
      const { name, avatar, workspaceMode, defaultModelSelection, permissionCeiling, soul } =
        botInput(hostId, "Second Bot");
      const at = yield* DateTime.now;
      yield* proposals.putCreate({
        proposalId,
        sourceThreadId: home.threadId,
        status: "pending",
        name,
        avatar,
        workspaceMode,
        defaultModelSelection,
        permissionCeiling,
        soul,
        role: "",
        enabledSkills: [],
        enabledMcpServers: [],
        requiresElevatedConfirmation: false,
        createdAt: DateTime.formatIso(at),
        expiresAt: DateTime.formatIso(DateTime.add(at, { minutes: 1 })),
      });

      const overlap = Effect.fnUntraced(function* <A, E>(mutation: Effect.Effect<A, E>) {
        const reading = yield* Deferred.make<void>();
        const resumeRead = yield* Deferred.make<void>();
        const firstBoundary = yield* Deferred.make<string>();
        beforeRead = Deferred.succeed(reading, undefined).pipe(
          Effect.andThen(Deferred.await(resumeRead)),
        );
        const reader = yield* bridge.context(home.threadId, "").pipe(Effect.forkScoped);
        yield* Deferred.await(reading);
        const tracer = Tracer.make({
          span(options) {
            if (
              options.name === "BotMemory.withMutations" ||
              options.name === "BotStore.transaction"
            ) {
              Deferred.doneUnsafe(firstBoundary, Effect.succeed(options.name));
            }
            return new Tracer.NativeSpan(options);
          },
        });
        const writer = yield* mutation.pipe(
          Effect.withTracer(tracer),
          Effect.withTracerEnabled(true),
          Effect.forkScoped,
        );
        const boundary = yield* Deferred.await(firstBoundary);
        // Interrupt the parked reader on regression so the test cannot leave a deadlocked writer.
        if (boundary !== "BotMemory.withMutations") yield* Fiber.interrupt(reader);
        expect(boundary).toBe("BotMemory.withMutations");
        yield* Deferred.succeed(resumeRead, undefined);
        expect(yield* Fiber.join(reader)).toContain("Atlas instructions");
        return yield* Fiber.join(writer);
      });

      const confirmed = yield* overlap(bots.confirmCreateProposal({ proposalId }));
      expect(confirmed.bot.name).toBe(name);
      yield* overlap(bots.remove({ botId: bot.id, confirmName: bot.name }));
      expect((yield* bots.list()).bots.map(({ id }) => id)).toEqual([confirmed.bot.id]);
    }).pipe(Effect.provide(runtime.layer));
  }).pipe(Effect.provide(node)),
);

it.effect(
  "restores isolated identities, frozen chats, history and recoverable memory after restart",
  () =>
    Effect.gen(function* () {
      const config = yield* makeConfig;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const captured = yield* Ref.make<readonly CapturingCodex.CapturedTurn[]>([]);
      const captureAdapter = CapturingCodex.makeCapturingCodexAdapter(captured, {
        response: "Atlas answer",
        modelSelection: BotBridge.toModelSelection(models[0]),
      });
      const sessionPolicies: ProviderAdapter.ProviderAdapterRuntimePolicy[] = [];
      const adapter = {
        ...captureAdapter,
        botCapabilities: verifiedBotCapabilities,
        openSession: (input: ProviderAdapter.ProviderAdapterOpenSessionInput) =>
          Effect.sync(() => sessionPolicies.push(input.runtimePolicy)).pipe(
            Effect.andThen(captureAdapter.openSession(input)),
          ),
      };
      const alternate = { ...adapters[2]!, botCapabilities: verifiedBotCapabilities };
      const first = harness(config, {
        adapters: [adapter, adapters[1]!, alternate],
        settings: { mcpServers: { "boreal-private-connector": fixtureMcpHttp } },
      });
      const persisted = yield* Effect.gen(function* () {
        const bots = yield* getBots;
        const identity = yield* ServerEnvironment.ServerEnvironmentIdentity;
        const host = yield* identity.getEnvironmentId;
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
        const atlas = yield* bots.create({ ...botInput(host), enabledSkills: ["atlas-skill"] });
        const boreal = yield* bots.create({
          ...botInput(host, "Boreal"),
          avatar: { kind: "color", value: "blue" },
          soul: "Boreal private instructions",
          defaultModelSelection: models[2],
          enabledSkills: ["boreal-skill"],
          enabledMcpServers: ["boreal-private-connector"],
          permissionCeiling: "approval-required",
        });
        const job = yield* bots.createChat({ botId: atlas.bot.id, title: "Atlas job" });
        const otherJob = yield* bots.createChat({ botId: boreal.bot.id, title: "Boreal job" });
        expect(atlas.bot.backingProjectId).not.toBe(boreal.bot.backingProjectId);
        expect(job.threadId).not.toBe(otherJob.threadId);
        const soul = { botId: atlas.bot.id, path: "SOUL.md" } as const;
        const memory = { ...soul, path: "MEMORY.md" } as const;
        const original = yield* bots.readMemoryFile(soul);
        const changed = yield* bots.writeMemoryFile({
          ...soul,
          expectedRevision: original.currentRevision,
          content: "Atlas updated soul",
        });
        yield* expectCode(
          bots.writeMemoryFile({
            ...soul,
            expectedRevision: original.currentRevision,
            content: "stale edit",
          }),
          "revision_conflict",
        );
        const rolledBack = yield* bots.rollbackMemoryFile({
          ...soul,
          revisionId: original.currentRevision,
          expectedRevision: changed.file.currentRevision,
        });
        expect(rolledBack.revision).toMatchObject({ version: 3, rolledBackFromVersion: 1 });
        expect(rolledBack.file.currentRevision).not.toBe(original.currentRevision);
        expect((yield* bots.listMemoryRevisions(soul)).items.map(({ version }) => version)).toEqual(
          [3, 2, 1],
        );
        expect(
          (yield* bots.getMemoryRevision({ ...soul, revisionId: changed.file.currentRevision }))
            .content,
        ).toBe("Atlas updated soul");
        const empty = yield* bots.readMemoryFile(memory);
        const memoryContent = "Atlas private memory";
        yield* bots.writeMemoryFile({
          ...memory,
          expectedRevision: empty.currentRevision,
          content: memoryContent,
        });
        const topicSlug = BotMemoryTopicSlug.make("inventory");
        yield* bots.createMemoryTopic({
          botId: atlas.bot.id,
          slug: topicSlug,
          content: "Atlas inventory\n" + "a".repeat(12_000),
        });
        yield* bots.createMemoryTopic({
          botId: boreal.bot.id,
          slug: topicSlug,
          content: "Boreal private inventory",
        });
        expect((yield* bots.readMemoryFile({ ...soul, botId: boreal.bot.id })).content).toBe(
          "Boreal private instructions",
        );
        expect((yield* bots.readMemoryFile({ ...memory, botId: boreal.bot.id })).content).toBe("");
        expect(
          (yield* bots.readMemoryFile({ botId: boreal.bot.id, path: "topics/inventory.md" }))
            .content,
        ).toBe("Boreal private inventory");
        const base = path.join(config.baseDir, "bots");
        const link = path.join(base, atlas.bot.id, "topics", "sibling.md");
        yield* fs.symlink(path.join(base, boreal.bot.id, "SOUL.md"), link);
        yield* expectCode(bots.readMemoryFile({ ...soul, path: "topics/sibling.md" }), "not_found");
        yield* expectCode(
          bots.createMemoryTopic({
            botId: atlas.bot.id,
            slug: BotMemoryTopicSlug.make("sibling"),
            content: "Do not follow links",
          }),
          "unsafe_memory",
        );
        yield* expectCode(
          bots.readMemoryFile({ ...soul, path: "topics/../../SOUL.md" as BotMemoryPath }),
          "not_found",
        );
        yield* expectCode(
          bots.createMemoryTopic({
            botId: atlas.bot.id,
            slug: "../../SOUL" as BotMemoryTopicSlug,
            content: "Traversal",
          }),
          "unsafe_memory",
        );
        yield* fs.remove(link);
        const cursor = yield* orchestrator.getThreadEventSequence(job.threadId);
        yield* bots.sendChatMessage({
          botId: atlas.bot.id,
          chatId: job.id,
          clientRequestId: BotClientRequestId.make("inventory"),
          text: "Review inventory",
        });
        yield* worker.drain();
        yield* orchestrator.streamDomainEventsFrom(cursor).pipe(
          Stream.filter(
            (event) =>
              event.threadId === job.threadId &&
              event.type === "run.updated" &&
              event.payload.status === "completed",
          ),
          Stream.runHead,
        );
        yield* worker.drain();
        const [turn] = yield* Ref.get(captured);
        expect(turn?.text).toContain("Atlas instructions");
        expect(turn?.text).toContain("Atlas private memory");
        expect(turn?.text).toContain("Atlas inventory");
        expect(sessionPolicies[0]).toMatchObject({
          sandboxPolicy: { type: "readOnly" },
          approvalPolicy: "never",
        });
        expect(turn?.text).not.toMatch(/Boreal|boreal-private-connector/);
        expect(turn?.text.length).toBeLessThan(9_000);
        const automation = yield* bots.upsertAutomation(scheduled(atlas.bot.id));
        const memoryPath = path.join(base, atlas.bot.id, "MEMORY.md");
        expect(yield* fs.exists(path.join(base, atlas.bot.id, "revisions"))).toBe(false);
        // SQLite committed the revision, but the atomic replacement was lost before the restart.
        yield* fs.writeFileString(memoryPath, "");
        return {
          atlas: atlas.bot,
          boreal: boreal.bot,
          job,
          otherJob,
          host,
          automation,
          memoryPath,
          memoryContent,
        };
      }).pipe(Effect.provide(first.layer), Effect.scoped);

      yield* Effect.gen(function* () {
        const bots = yield* getBots;
        const host = yield* ServerEnvironment.ServerEnvironmentIdentity;
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        expect(yield* host.getEnvironmentId).toBe(persisted.host);
        const atlas = yield* bots.get({ botId: persisted.atlas.id });
        const boreal = yield* bots.get({ botId: persisted.boreal.id });
        expect(atlas.bot).toEqual(persisted.atlas);
        expect(boreal.bot).toEqual(persisted.boreal);
        for (const [detail, job] of [
          [atlas, persisted.job],
          [boreal, persisted.otherJob],
        ] as const) {
          expect(detail.chats).toContainEqual(
            expect.objectContaining({ id: detail.bot.homeChatId, kind: "home" }),
          );
          expect(detail.chats).toContainEqual(
            expect.objectContaining({
              id: job.id,
              threadId: job.threadId,
              frozenModelSelection: job.frozenModelSelection,
              permissionCeiling: job.permissionCeiling,
            }),
          );
        }
        const botId = atlas.bot.id;
        const sql = yield* SqlClient.SqlClient;
        expect((yield* bots.readMemoryFile({ botId, path: "MEMORY.md" })).content).toBe(
          persisted.memoryContent,
        );
        expect(yield* fs.readFileString(persisted.memoryPath)).toBe(persisted.memoryContent);
        expect(
          (yield* orchestrator.getThreadRecords(persisted.job.threadId, ["messages"])).messages,
        ).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ text: "Review inventory", role: "user" }),
          ]),
        );
        expect(
          (yield* orchestrator.getThreadRecords(persisted.job.threadId, ["turnItems"])).turnItems,
        ).toContainEqual(
          expect.objectContaining({ type: "assistant_message", text: "Atlas answer" }),
        );
        yield* bots.update({
          botId,
          defaultModelSelection: models[2],
          permissionCeiling: "approval-required",
        });
        const newJob = yield* bots.createChat({ botId, title: "After updating defaults" });
        expect(newJob).toMatchObject({
          frozenModelSelection: models[2],
          permissionCeiling: "approval-required",
        });
        expect(
          (yield* bots.get({ botId })).chats.find(({ id }) => id === persisted.job.id),
        ).toMatchObject({ frozenModelSelection: models[0], permissionCeiling: "read-only" });
        const migrated = yield* bots.migrateChatRuntime({
          botId,
          chatId: persisted.job.id,
          modelSelection: models[2],
          permissionCeiling: "approval-required",
        });
        expect(migrated).toMatchObject({
          threadId: persisted.job.threadId,
          frozenModelSelection: models[2],
          permissionCeiling: "approval-required",
        });
        yield* expectCode(bots.remove({ botId, confirmName: "atlas" }), "confirmation_mismatch");
        expect((yield* bots.get({ botId })).automations).toMatchObject([persisted.automation]);
        yield* bots.remove({ botId, confirmName: "Atlas" });
        yield* expectCode(bots.get({ botId }), "not_found");
        expect(yield* sql`SELECT id FROM y3_bot_automations WHERE bot_id = ${botId}`).toEqual([]);
        expect(
          yield* sql`SELECT revision_id FROM y3_bot_memory_revisions WHERE bot_id = ${botId}`,
        ).toEqual([]);
        expect(yield* fs.exists(path.dirname(persisted.memoryPath))).toBe(false);
        expect(yield* orchestrator.getThreadShell(persisted.job.threadId)).toBeNull();
        expect((yield* bots.list()).bots.map(({ id }) => id)).toEqual([persisted.boreal.id]);
      }).pipe(
        Effect.provide(
          harness(config, { adapters: [adapters[0]!, adapters[1]!, alternate] }).layer,
        ),
        Effect.scoped,
      );
    }).pipe(Effect.provide(node)),
);

it.effect(
  "reclaims private Bot projects and chats while preserving external projects and worktrees",
  () =>
    Effect.gen(function* () {
      const config = yield* makeConfig;
      const persisted = yield* Effect.gen(function* () {
        const bots = yield* getBots;
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const projects = yield* ProjectService.ProjectService;
        const identity = yield* ServerEnvironment.ServerEnvironmentIdentity;
        const threads = yield* ThreadManagementService.ThreadManagementService;
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        const host = yield* identity.getEnvironmentId;
        const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
        const git = yield* GitVcsDriver.GitVcsDriver;
        const userProject = yield* initGitProject();
        const worktree = path.join(config.baseDir, "preserved-user-worktree");
        yield* git.execute({
          operation: "test.user-worktree",
          cwd: userProject.workspaceRoot,
          args: ["worktree", "add", "--detach", worktree, "HEAD"],
        });
        const user = yield* bots.create({
          ...botInput(host, "User project Bot"),
          workspaceMode: "project",
          projectId: userProject.id,
        });
        const userJob = yield* bots.createChat({
          botId: user.bot.id,
          projectId: userProject.id,
          title: "External job",
        });
        const prUrl = "https://github.com/example/user-project/pull/8";
        yield* orchestrator.dispatch({
          type: "thread.pull-request.link",
          commandId: CommandId.make("link-user-project-pr"),
          threadId: userJob.threadId,
          host: "github.com",
          repository: "example/user-project",
          number: 8,
          url: prUrl,
          source: "manual",
        });
        const isolated = yield* Effect.forEach(["Atlas", "Boreal"], (name) =>
          Effect.gen(function* () {
            const {
              bot,
              chats: [home],
            } = yield* bots.create(botInput(host, name));
            const projectId = bot.backingProjectId!;
            const project = Option.getOrThrow(yield* projects.getById(projectId));
            const artifact = path.join(project.workspaceRoot, "keep.txt");
            yield* fs.writeFileString(artifact, name);
            yield* threads.dispatch(
              nativeMessage(home!.threadId, `retained-${name}`, "Keep this history"),
            );
            return { bot, projectId, artifact, threadId: home!.threadId };
          }),
        );
        const events = yield* Queue.unbounded<Stream.Success<typeof bots.subscribeIndex>>();
        yield* bots.subscribeIndex.pipe(
          Stream.runForEach((event) => Queue.offer(events, event)),
          Effect.forkScoped,
        );
        expect(yield* Queue.take(events)).toMatchObject({
          type: "snapshot",
          deletedBackingProjectIds: [],
        });
        for (const { bot, projectId, artifact, threadId } of isolated) {
          const cursor = yield* orchestrator.getThreadEventSequence(threadId);
          const removal = yield* bots
            .remove({ botId: bot.id, confirmName: bot.name })
            .pipe(Effect.forkScoped);
          yield* waitFor(
            threadId,
            cursor,
            (event) =>
              event.type === "turn-item.updated" && event.payload.type === "run_interrupt_request",
          );
          yield* worker.drain();
          yield* Fiber.join(removal);
          expect(yield* Queue.take(events)).toMatchObject({
            type: "delta",
            removed: [bot.id],
            deletedBackingProjectIds: [projectId],
          });
          expect(Option.getOrThrow(yield* projects.getById(projectId)).archivedAt).not.toBeNull();
          expect(yield* fs.exists(artifact)).toBe(false);
          const denial = yield* Effect.flip(
            threads.dispatch(nativeMessage(threadId, `deleted-${bot.name}`)),
          );
          expect(denial).toMatchObject({
            cause: { _tag: "Y3BotsError", code: "deleted", botId: bot.id },
          });
        }
        yield* bots.remove({ botId: user.bot.id, confirmName: user.bot.name });
        expect(yield* Queue.take(events)).toMatchObject({ type: "delta", removed: [user.bot.id] });
        expect(Option.getOrThrow(yield* projects.getById(userProject.id)).archivedAt).toBeNull();
        expect(yield* fs.exists(path.join(userProject.workspaceRoot, ".git"))).toBe(true);
        expect(yield* fs.readFileString(path.join(worktree, "README.md"))).toBe(
          "Initial Git fixture\n",
        );
        return { isolated, userThread: userJob.threadId, prUrl };
      }).pipe(Effect.provide(harness(config).layer), Effect.scoped);
      yield* Effect.gen(function* () {
        const bots = yield* getBots;
        const fs = yield* FileSystem.FileSystem;
        const bridge = yield* BotBridge.BotExecutionBridge;
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        const { isolated, userThread, prUrl } = persisted;
        const snapshot = Option.getOrThrow(yield* bots.subscribeIndex.pipe(Stream.runHead));
        expect(snapshot).toMatchObject({
          type: "snapshot",
          bots: [],
          deletedBackingProjectIds: expect.arrayContaining(
            isolated.map(({ projectId }) => projectId),
          ),
        });
        expect(snapshot.deletedBackingProjectIds).toHaveLength(3);
        for (const { bot, artifact, threadId } of isolated) {
          expect(yield* fs.exists(artifact)).toBe(false);
          expect(yield* orchestrator.getThreadShell(threadId)).toBeNull();
          const start = yield* Effect.flip(
            bridge.beforeTurn({
              threadId,
              messageId: MessageId.make("already-queued"),
              modelSelection: BotBridge.toModelSelection(models[0]),
              runtimeMode: "approval-required",
            }),
          );
          expect(start).toMatchObject({ code: "deleted", botId: bot.id });
          const mutate = yield* Effect.flip(
            orchestrator.dispatch({
              type: "thread.delete",
              commandId: CommandId.make(`deleted-history-${bot.name}`),
              threadId,
            }),
          );
          expect(mutate).toMatchObject({ cause: { code: "deleted", botId: bot.id } });
        }
        expect(yield* orchestrator.getThreadShell(userThread)).toBeNull();
        expect(
          (yield* orchestrator.getThreadRecords(userThread, [])).thread.pullRequests,
        ).toContainEqual(expect.objectContaining({ url: prUrl }));
      }).pipe(Effect.provide(harness(config).layer), Effect.scoped);
    }).pipe(Effect.provide(node)),
);

it.effect("deletes only after active Home and Job Chat runs stop and queued messages cancel", () =>
  Effect.gen(function* () {
    const config = yield* makeConfig;
    const captured = yield* Ref.make<readonly CapturingCodex.CapturedTurn[]>([]);
    const adapter = CapturingCodex.makeCapturingCodexAdapter(captured, {
      modelSelection: BotBridge.toModelSelection(models[0]),
      response: "Should never finish",
      holdTurn: Effect.never,
    });
    const runtime = harness(config, {
      adapters: [{ ...adapter, botCapabilities: verifiedBotCapabilities }],
    });
    yield* Effect.gen(function* () {
      const bots = yield* getBots;
      const identity = yield* ServerEnvironment.ServerEnvironmentIdentity;
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
      const {
        bot,
        chats: [home],
      } = yield* bots.create(botInput(yield* identity.getEnvironmentId));
      const job = yield* bots.createChat({ botId: bot.id, title: "Job" });
      const chats = [home!, job];
      for (const chat of chats) {
        const cursor = yield* orchestrator.getThreadEventSequence(chat.threadId);
        yield* bots.sendChatMessage({
          botId: bot.id,
          chatId: chat.id,
          text: "Running",
          clientRequestId: BotClientRequestId.make(`running:${chat.id}`),
        });
        yield* worker.drain();
        yield* waitFor(
          chat.threadId,
          cursor,
          (event) => event.type === "provider-turn.updated" && event.payload.status === "running",
        );
        const queued = yield* bots.sendChatMessage({
          botId: bot.id,
          chatId: chat.id,
          text: "Queued",
          clientRequestId: BotClientRequestId.make(`queued:${chat.id}`),
        });
        expect(queued.status).toBe("queued");
      }
      const sink = yield* EventSink.EventSinkV2;
      const sequence = yield* sink.latestSequence();
      const subscribed = yield* Deferred.make<void>();
      const threadIds = new Set(chats.map(({ threadId }) => threadId));
      const remaining = new Set(threadIds);
      // The purge may remove projections and old events before remove returns.
      const observed = yield* sink.stream().pipe(
        Stream.tap(() => Deferred.succeed(subscribed, undefined)),
        Stream.filter(
          (stored) => stored.sequence > sequence && threadIds.has(stored.event.threadId),
        ),
        Stream.takeUntil(({ event }) => {
          if (event.type === "thread.deleted") remaining.delete(event.threadId);
          return remaining.size === 0;
        }),
        Stream.runCollect,
        Effect.forkScoped,
      );
      yield* Deferred.await(subscribed);
      yield* EffectWorker.runDaemonWithOptions().pipe(Effect.forkScoped);
      expect((yield* bots.remove({ botId: bot.id, confirmName: bot.name })).report).toMatchObject({
        status: "completed",
        lastError: null,
      });
      const events = Array.from(yield* Fiber.join(observed), ({ event }) => event);
      const threads = yield* ThreadManagementService.ThreadManagementService;
      for (const chat of chats) {
        const history = events.filter((event) => event.threadId === chat.threadId);
        expect(
          history.some(
            (event) =>
              event.type === "turn-item.updated" && event.payload.type === "run_interrupt_request",
          ),
        ).toBe(true);
        expect(
          history.some(
            (event) =>
              event.type === "provider-turn.updated" && event.payload.status === "interrupted",
          ),
        ).toBe(true);
        const terminalRuns = new Map(
          history.flatMap((event) =>
            event.type === "run.updated" && event.payload.completedAt !== null
              ? [[event.payload.id, event.payload]]
              : [],
          ),
        );
        expect([...terminalRuns.values()].sort((a, b) => a.ordinal - b.ordinal)).toMatchObject([
          { completedAt: expect.anything() },
          { status: "cancelled" },
        ]);
        const cursor = yield* orchestrator.getThreadEventSequence(chat.threadId);
        const denied = yield* Effect.flip(
          threads.dispatch(nativeMessage(chat.threadId, "too-late")),
        );
        expect(denied).toMatchObject({ cause: { code: "deleted", botId: bot.id } });
        expect(yield* orchestrator.getThreadEventSequence(chat.threadId)).toBe(cursor);
      }
      expect(yield* Ref.get(captured)).toHaveLength(2);
    }).pipe(Effect.provide(runtime.layer), Effect.scoped);
  }).pipe(Effect.provide(node)),
);

const launchOrdinaryThread = Effect.fnUntraced(function* (
  name: string,
  checkout?: string,
  useWorktree = false,
) {
  const project = yield* initGitProject(name, checkout);
  const launch = yield* ThreadLaunchService.ThreadLaunchService;
  return yield* launch.launch({
    commandId: CommandId.make(name),
    threadId: ThreadId.make(name),
    projectId: project.id,
    title: "Ordinary thread",
    modelSelection: BotBridge.toModelSelection(models[0]),
    runtimeMode: "approval-required",
    interactionMode: "default",
    workspaceStrategy: useWorktree
      ? { type: "worktree", baseRef: "main", branch: name }
      : { type: "root" },
    createdBy: "user",
    creationSource: "web",
  });
});

it.effect("isolates two authorized projects and revokes only the selected project", () =>
  Effect.gen(function* () {
    const config = yield* makeConfig;
    const fs = yield* FileSystem.FileSystem;
    const checkouts = yield* Effect.forEach(["A", "B", "C"], () => fs.makeTempDirectoryScoped());
    const turns: McpToolkitSupport.ScriptedStartedTurn[] = [];
    const opened: ProviderAdapter.ProviderAdapterOpenSessionInput[] = [];
    const runtime = harness(config, {
      active: true,
      adapters: ([0, 2] as const).map((index) => {
        const adapter = scripted(index, config.baseDir, turns, ({ providerTurnId }) =>
          Effect.gen(function* () {
            const { turn, events } = turns.find(
              ({ turn }) => `provider-turn:${turn.attemptId}` === providerTurnId,
            )!;
            yield* Queue.offer(events, {
              type: "turn.terminal",
              driver: turn.providerThread.driver,
              providerThreadId: turn.providerThread.id,
              providerTurnId,
              runOrdinal: turn.runOrdinal,
              status: "interrupted",
              failure: null,
              threadDisposition: "reusable",
            });
          }),
        );
        return {
          ...adapter,
          openSession: (input: ProviderAdapter.ProviderAdapterOpenSessionInput) =>
            adapter
              .openSession(input)
              .pipe(Effect.tap(() => Effect.sync(() => opened.push(input)))),
        };
      }),
    });
    const persisted = yield* Effect.gen(function* () {
      const bots = yield* getBots;
      const identity = yield* ServerEnvironment.ServerEnvironmentIdentity;
      const threads = yield* ThreadManagementService.ThreadManagementService;
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
      const sessions = yield* ProviderSessionManager.ProviderSessionManagerV2;
      const bridge = yield* BotBridge.BotExecutionBridge;
      const projects = yield* ProjectService.ProjectService;
      const taskFolders = yield* TaskFolders.TaskFolders;
      const path = yield* Path.Path;
      const terminal = yield* RpcTest.makeClient(TerminalWsRpcGroup).pipe(
        Effect.provide(
          Layer.mergeAll(
            layerTerminalWsRpc,
            RpcAuthorization.layer([AuthTerminalReadScope]),
            RpcInstrumentation.makeRpcInstrumentationLayer({
              userAgent: undefined,
              surface: "web",
            }),
          ),
        ),
      );
      const [a, b, c] = yield* Effect.forEach(checkouts, (checkout, index) =>
        launchOrdinaryThread(`scope-${index}`, checkout),
      );
      const projectA = a!.projection.thread.projectId;
      const projectB = b!.projection.thread.projectId;
      const projectC = c!.projection.thread.projectId;
      const {
        bot,
        chats: [home],
        authorizedProjectIds,
      } = yield* bots.create({
        ...botInput(yield* identity.getEnvironmentId, "Frontend Engineer"),
        authorizedProjectIds: [projectA, projectB],
        permissionCeiling: "auto",
      });
      const botId = bot.id;
      const homeProject = Option.getOrThrow(yield* projects.getById(bot.backingProjectId!));
      expect(authorizedProjectIds).toEqual([projectA, projectB]);
      expect(home?.projectId).toBe(homeProject.id);
      for (const update of [{ workspaceRoot: checkouts[0]! }, { scripts: [] }]) {
        expect(
          yield* projects
            .update({
              projectId: homeProject.id,
              commandId: CommandId.make(`reject-backing-${Object.keys(update)[0]}`),
              ...update,
            })
            .pipe(Effect.flip),
        ).toMatchObject({ _tag: "ProjectInvalidError" });
      }
      expect(
        yield* taskFolders
          .addRepository({
            threadId: home!.threadId,
            repositoryPath: path.join(homeProject.workspaceRoot, "nested"),
          })
          .pipe(Effect.flip),
      ).toMatchObject({ detail: expect.stringContaining("private workspace") });
      expect(
        yield* terminal[WS_METHODS.terminalObserve]({
          threadId: home!.threadId,
          terminalId: "main",
        }).pipe(Stream.runHead, Effect.flip),
      ).toMatchObject({ _tag: "EnvironmentAuthorizationError" });
      yield* expectCode(
        bots.authorizeProject({ botId, projectId: homeProject.id, confirmed: true }),
        "forbidden",
      );
      const inputs = yield* Effect.forEach([a!, b!, c!], ({ threadId }, i) =>
        Effect.gen(function* () {
          const preview = yield* bots.previewThreadAssignment({ threadId });
          const [candidate] = preview.candidates;
          expect(candidate).toMatchObject(
            i < 2
              ? { ineligibleReason: null, canAuthorizeProject: false }
              : { ineligibleReason: "project_not_authorized", canAuthorizeProject: true },
          );
          expect(candidate?.preview?.effectiveCeiling).toBe("approval-required");
          return {
            threadId,
            botId,
            expectedAuthorityEpoch: 0,
            expectedConfirmationVersion: candidate!.preview!.confirmationVersion,
            clientRequestId: BotClientRequestId.make(`scope-assign-${i}`),
          };
        }),
      );
      const blocked = yield* bots.assignThread(inputs[2]!).pipe(Effect.flip);
      expect(blocked).toMatchObject({
        code: "forbidden",
        authorizationReason: "project_not_authorized",
      });
      const [assignedA, assignedB] = yield* Effect.forEach(inputs.slice(0, 2), bots.assignThread);
      const chatA = assignedA!.assignment!.chatId;
      const chatB = assignedB!.assignment!.chatId;
      const jobA = yield* bots.createChat({ botId, projectId: projectA, title: "Project A Jobs" });
      const startJob = (text: string) =>
        bots.sendChatMessage({
          botId,
          chatId: jobA.id,
          text,
          clientRequestId: BotClientRequestId.make(text),
        });
      yield* startJob("job-before-revocation");
      yield* worker.drain();
      const jobTurn = turns.find(({ turn }) => turn.threadId === jobA.threadId)!;
      const oldSession = jobTurn.turn.providerThread.providerSessionId;
      expect(oldSession).not.toBeNull();
      const jobCursor = yield* orchestrator.getThreadEventSequence(jobA.threadId);
      yield* finishTurn(jobTurn, "ready for revocation");
      yield* waitFor(
        jobA.threadId,
        jobCursor,
        (event) => event.type === "run.updated" && event.payload.completedAt !== null,
      );
      yield* worker.drain();
      yield* bots.createMemoryTopic({
        botId,
        projectId: projectA,
        slug: BotMemoryTopicSlug.make("frontend"),
        content: "Private frontend marker for A",
      });
      const memberships = [
        { chatId: chatA, threadId: a!.threadId },
        { chatId: chatB, threadId: b!.threadId },
        home!,
      ];
      for (const [i, { threadId }] of memberships.entries()) {
        const context = yield* bridge.context(threadId, "frontend");
        expect(context).toContain("Atlas instructions");
        expect(context.includes("Private frontend marker for A")).toBe(i === 0);
      }
      for (const action of ["git", "scripts", "terminal", "move"] as const)
        yield* expectCode(
          bridge.assertWorkspaceActionAllowed({
            action,
            cwd: homeProject.workspaceRoot,
            projectId: homeProject.id,
          }),
          "forbidden",
        );
      yield* bridge.assertWorkspaceActionAllowed({
        action: "editor",
        cwd: homeProject.workspaceRoot,
      });
      yield* bridge.assertWorkspaceActionAllowed({
        action: "editor",
        cwd: checkouts[0]!,
        threadId: a!.threadId,
      });
      yield* expectCode(
        bridge.assertWorkspaceActionAllowed({
          action: "git",
          cwd: checkouts[1]!,
          threadId: a!.threadId,
        }),
        "forbidden",
      );
      yield* bridge.assertWorkspaceActionAllowed({
        action: "terminal",
        cwd: checkouts[2]!,
        threadId: c!.threadId,
      });
      yield* bots.sendChatMessage({
        botId,
        chatId: chatA,
        text: "active A",
        clientRequestId: BotClientRequestId.make("active-A"),
      });
      yield* bots.sendChatMessage({
        botId,
        chatId: chatB,
        text: "active B",
        clientRequestId: BotClientRequestId.make("active-B"),
      });
      yield* bots.sendChatMessage({
        botId,
        chatId: home!.id,
        text: "active Home",
        clientRequestId: BotClientRequestId.make("active-home"),
      });
      yield* worker.drain();
      for (const [i, { threadId }] of memberships.entries()) {
        const turn = turns.find(({ turn }) => turn.threadId === threadId)?.turn;
        expect(yield* fs.realPath(turn!.runtimePolicy.cwd!)).toBe(
          yield* fs.realPath(i === 2 ? homeProject.workspaceRoot : checkouts[i]!),
        );
      }
      const delegate = yield* RpcTest.makeClient(Y3BotsRpcGroup);
      const workerInput = {
        botId,
        chatId: chatA,
        title: "A Worker",
        prompt: "Review A",
        modelSelection: models[2],
      };
      yield* expectCode(
        delegate[rpc.delegateWorker]({
          ...workerInput,
          projectId: projectB,
          clientRequestId: BotClientRequestId.make("reject-B-worker"),
        }),
        "forbidden",
      );
      const workerA = yield* delegate[rpc.delegateWorker]({
        ...workerInput,
        clientRequestId: BotClientRequestId.make("start-A-worker"),
      });
      const tracker = yield* WorktreeSetupTracker.WorktreeSetupTracker;
      yield* tracker.awaitWorkspaceRelease(workerA.workerThreadId!);
      yield* worker.drain();
      const workerShell = (yield* threads.getThreadShell(workerA.workerThreadId!))!;
      expect(workerShell.projectId).toBe(projectA);
      expect(workerShell.activityRunStatus).toBe("running");
      expect(workerShell.worktreePath).not.toBeNull();
      expect(
        yield* orchestrator
          .dispatch({
            type: "thread.metadata.update",
            commandId: CommandId.make("reject-worker-workspace-rebind"),
            threadId: workerShell.id,
            worktreePath: path.join(checkouts[0]!, "other-checkout"),
          })
          .pipe(Effect.result),
      ).toMatchObject({ _tag: "Failure" });
      const queued = yield* bots.sendChatMessage({
        botId,
        chatId: chatA,
        text: "queued A",
        clientRequestId: BotClientRequestId.make("queued-A"),
      });
      const automation = yield* bots.upsertAutomation({
        ...scheduled(botId),
        destination: { type: "job_chat", projectId: projectA, jobChatId: jobA.id },
      });
      const clients = yield* Effect.forEach(["local", "peer"], () =>
        Effect.gen(function* () {
          const events = yield* Queue.unbounded<BotIndexEvent>();
          const client = yield* RpcTest.makeClient(Y3BotsRpcGroup);
          yield* client[rpc.subscribeIndex]({}).pipe(
            Stream.filter(
              (event) => event.type === "snapshot" || event.authorityChanges !== undefined,
            ),
            Stream.runForEach((event) => Queue.offer(events, event)),
            Effect.forkScoped,
          );
          expect((yield* Queue.take(events)).type).toBe("snapshot");
          return events;
        }),
      );
      const runStates = (threadId: ThreadId) =>
        orchestrator
          .getThreadRecords(threadId, ["runs"])
          .pipe(Effect.map(({ runs }) => runs.map(({ id, status }) => ({ id, status }))));
      const unaffectedRuns = yield* Effect.forEach(memberships.slice(1), ({ threadId }) =>
        runStates(threadId),
      );
      expect(unaffectedRuns.map((runs) => runs.map(({ status }) => status))).toEqual([
        ["running"],
        ["running"],
      ]);
      expect(yield* sessions.isLive(oldSession!)).toBe(true);
      const sequence = yield* orchestrator.getThreadEventSequence(a!.threadId);
      const workerSequence = yield* orchestrator.getThreadEventSequence(workerA.workerThreadId!);
      const revoking = yield* bots
        .revokeProjectAuthorization({ botId, projectId: projectA })
        .pipe(Effect.forkScoped);
      yield* waitFor(
        a!.threadId,
        sequence,
        (event) =>
          event.type === "turn-item.updated" && event.payload.type === "run_interrupt_request",
      );
      yield* worker.drain();
      yield* waitFor(
        workerA.workerThreadId!,
        workerSequence,
        (event) => event.type === "run.updated" && event.payload.completedAt !== null,
      );
      yield* worker.drain();
      expect((yield* Fiber.join(revoking)).revokedAt).toBeDefined();
      for (const events of clients)
        expect(yield* Queue.take(events)).toMatchObject({
          type: "delta",
          authorityChanges: [{ threadId: a!.threadId, authorityEpoch: 2, assignment: null }],
        });
      const detail = yield* bots.get({ botId });
      expect(detail.authorizedProjectIds).toEqual([projectB]);
      expect(detail.bot.authVersion).toBe(bot.authVersion + 1);
      expect(detail.automations.find(({ id }) => id === automation.id)?.enabled).toBe(false);
      expect(detail.workers.find(({ id }) => id === workerA.id)?.status).toBe("stopped");
      expect((yield* threads.getThreadShell(a!.threadId))?.runtimeMode).toBe("approval-required");
      expect((yield* orchestrator.getThreadRecords(a!.threadId, ["runs"])).runs).toContainEqual(
        expect.objectContaining({ id: queued.id, status: "cancelled" }),
      );
      for (const [index, { threadId }] of memberships.slice(1).entries())
        expect(yield* runStates(threadId)).toEqual(unaffectedRuns[index]);
      yield* expectCode(
        bridge.assertWorkspaceActionAllowed({
          action: "editor",
          cwd: checkouts[0]!,
          threadId: jobA.threadId,
        }),
        "forbidden",
      );
      yield* bridge.assertWorkspaceActionAllowed({
        action: "git",
        cwd: checkouts[0]!,
        threadId: a!.threadId,
      });
      const subdirectory = path.join(workerShell.worktreePath!, "subdirectory");
      for (const action of ["git", "editor", "terminal", "task-folder"] as const) {
        yield* expectCode(
          bridge.assertWorkspaceActionAllowed({ action, cwd: subdirectory }),
          "forbidden",
        );
        yield* bridge.assertWorkspaceActionAllowed({
          action,
          cwd: `${workerShell.worktreePath!}-sibling`,
        });
      }
      expect(
        yield* terminal[WS_METHODS.terminalObserve]({
          threadId: jobA.threadId,
          terminalId: "main",
        }).pipe(Stream.runHead, Effect.flip),
      ).toMatchObject({ _tag: "EnvironmentAuthorizationError" });
      expect(
        yield* taskFolders
          .addRepository({
            threadId: jobA.threadId,
            repositoryPath: checkouts[0]!,
          })
          .pipe(Effect.flip),
      ).toMatchObject({ _tag: "TaskFolderError", detail: "Y3 Bots: forbidden" });
      expect(
        (yield* orchestrator.getThreadRecords(jobA.threadId, ["providerSessions"]))
          .providerSessions,
      ).toEqual([]);
      expect(yield* sessions.isLive(oldSession!)).toBe(false);
      yield* bots.authorizeProject({ botId, projectId: projectA, confirmed: true });
      yield* startJob("job-after-reauthorization");
      yield* worker.drain();
      const newJobTurn = turns.findLast(({ turn }) => turn.threadId === jobA.threadId)!;
      expect(newJobTurn).not.toBe(jobTurn);
      const jobOpens = opened.filter(({ threadId }) => threadId === jobA.threadId);
      expect(jobOpens).toHaveLength(2);
      expect(jobOpens[1]?.botPolicyFingerprint).not.toBe(jobOpens[0]?.botPolicyFingerprint);
      expect(jobOpens[1]?.resumeFromSession).toBeUndefined();
      const newJobCursor = yield* orchestrator.getThreadEventSequence(jobA.threadId);
      yield* finishTurn(newJobTurn, "new provider session");
      yield* waitFor(
        jobA.threadId,
        newJobCursor,
        (event) =>
          event.type === "run.updated" &&
          event.payload.id === newJobTurn.turn.runId &&
          event.payload.completedAt !== null,
      );
      yield* worker.drain();
      yield* bots.revokeProjectAuthorization({ botId, projectId: projectA });
      const refreshed = yield* bots.previewThreadAssignment({ threadId: c!.threadId });
      const authorized = yield* bots.assignThread({
        ...inputs[2]!,
        authorizeProject: true,
        expectedConfirmationVersion: refreshed.candidates[0]!.preview!.confirmationVersion,
      });
      expect(authorized.assignment?.botId).toBe(botId);
      return {
        botId,
        projectB,
        projectC,
        oldJob: jobA.threadId,
        first: a!.threadId,
        second: b!.threadId,
      };
    }).pipe(Effect.provide(runtime.layer), Effect.scoped);
    yield* Effect.gen(function* () {
      const bots = yield* getBots;
      const bridge = yield* BotBridge.BotExecutionBridge;
      const index = yield* bots.list();
      expect(index.bots[0]?.authorizedProjectIds).toEqual([persisted.projectB, persisted.projectC]);
      expect(index.assignments?.map(({ threadId }) => threadId)).toContain(persisted.second);
      expect(index.assignments?.map(({ threadId }) => threadId)).not.toContain(persisted.first);
      yield* expectCode(
        bridge.assertWorkspaceActionAllowed({ action: "terminal", threadId: persisted.oldJob }),
        "forbidden",
      );
    }).pipe(Effect.provide(harness(config).layer), Effect.scoped);
  }).pipe(Effect.provide(node)),
);

it.effect("decouples a v11 project Bot without rewriting memory or its old Home thread", () =>
  Effect.gen(function* () {
    const config = yield* makeConfig;
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const checkout = yield* fs.makeTempDirectoryScoped();
    const legacy = yield* Effect.gen(function* () {
      const bots = yield* getBots;
      const sql = yield* SqlClient.SqlClient;
      const identity = yield* ServerEnvironment.ServerEnvironmentIdentity;
      const project = yield* initGitProject("v11-project", checkout);
      const {
        bot,
        chats: [home],
      } = yield* bots.create({
        ...botInput(yield* identity.getEnvironmentId),
        workspaceMode: "project",
        projectId: project.id,
      });
      const old = yield* bots.createChat({
        botId: bot.id,
        projectId: project.id,
        title: "Old project Home",
      });
      yield* bots.sendChatMessage({
        botId: bot.id,
        chatId: old.id,
        text: "Historical project question",
        clientRequestId: BotClientRequestId.make("legacy-history"),
      });
      const memory = { botId: bot.id, path: "MEMORY.md" } as const;
      yield* bots.writeMemoryFile({
        ...memory,
        content: "Retained memory",
        expectedRevision: (yield* bots.readMemoryFile(memory)).currentRevision,
      });
      yield* sql`DELETE FROM y3_bot_chats WHERE id = ${home!.id}`;
      yield* sql`UPDATE y3_bot_chats SET kind = 'home' WHERE id = ${old.id}`;
      yield* sql`UPDATE y3_bot_bots SET backing_project_id = NULL, home_chat_id = ${old.id} WHERE id = ${bot.id}`;
      yield* sql`DROP TABLE y3_bot_project_authorizations`;
      yield* sql`DROP TABLE y3_bot_deletion_jobs`;
      yield* sql`DROP TABLE y3_bot_owned_worktrees`;
      yield* sql`ALTER TABLE y3_bot_bots DROP COLUMN project_revocation_version`;
      yield* sql`ALTER TABLE y3_bot_memory_revisions DROP COLUMN scope_project_id`;
      yield* sql`DELETE FROM y3_bot_migrations WHERE version = 12`;
      const botDir = path.join(config.baseDir, "bots", bot.id);
      const workspace = path.join(botDir, "workspace");
      yield* fs.remove(workspace);
      return { bot, old, botDir, workspace, projectId: project.id };
    }).pipe(Effect.provide(harness(config).layer), Effect.scoped);
    yield* Effect.gen(function* () {
      const bots = yield* getBots;
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const detail = yield* bots.get({ botId: legacy.bot.id });
      expect(detail.authorizedProjectIds).toEqual([legacy.projectId]);
      expect(detail.bot.backingProjectId).toBe(legacy.bot.backingProjectId);
      expect(detail.bot.homeChatId).not.toBe(legacy.old.id);
      expect(detail.chats).toContainEqual(
        expect.objectContaining({
          id: detail.bot.homeChatId,
          kind: "home",
          projectId: detail.bot.backingProjectId,
        }),
      );
      expect(detail.chats).toContainEqual(
        expect.objectContaining({
          id: legacy.old.id,
          kind: "job",
          projectId: legacy.projectId,
          threadId: legacy.old.threadId,
        }),
      );
      expect(
        (yield* orchestrator.getThreadRecords(legacy.old.threadId, ["messages"])).messages,
      ).toContainEqual(expect.objectContaining({ text: "Historical project question" }));
      expect(yield* fs.exists(legacy.workspace)).toBe(true);
      expect(yield* fs.readFileString(path.join(legacy.botDir, "SOUL.md"))).toBe(
        "Atlas instructions",
      );
      expect(yield* fs.readFileString(path.join(legacy.botDir, "MEMORY.md"))).toBe(
        "Retained memory",
      );
      expect((yield* bots.get({ botId: legacy.bot.id })).chats.map(({ id }) => id)).toEqual(
        detail.chats.map(({ id }) => id),
      );
    }).pipe(Effect.provide(harness(config).layer), Effect.scoped);
  }).pipe(Effect.provide(node)),
);

const pauseAuthorityAdmission = Effect.fnUntraced(function* (commandId: CommandId) {
  const bridge = yield* BotBridge.BotExecutionBridge;
  const entered = yield* Deferred.make<void>();
  const resume = yield* Deferred.make<void>();
  const beforeDispatch = bridge.beforeDispatch;
  const spy = vi
    .spyOn(bridge, "beforeDispatch")
    .mockImplementation((command) =>
      command.commandId === commandId
        ? beforeDispatch(command).pipe(
            Effect.tap(() =>
              Deferred.succeed(entered, undefined).pipe(Effect.andThen(Deferred.await(resume))),
            ),
          )
        : beforeDispatch(command),
    );
  const restore = Effect.sync(() => spy.mockRestore());
  yield* Effect.addFinalizer(() => restore);
  return {
    entered: Deferred.await(entered),
    resume: restore.pipe(Effect.andThen(Deferred.succeed(resume, undefined))),
  };
});

it.effect(
  "moves an ordinary conversation through Bot authorities without reusing native history",
  () =>
    Effect.gen(function* () {
      const config = yield* makeConfig;
      const turns: McpToolkitSupport.ScriptedStartedTurn[] = [];
      const opens: ProviderAdapter.ProviderAdapterOpenSessionInput[] = [];
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const checkout = yield* fs.makeTempDirectoryScoped({ prefix: "y3-authority-restart-" });
      const skills = yield* Effect.forEach(
        ["Atlas", "Boreal", "Cetus", "forbidden", "thread-disabled"],
        (name) =>
          Effect.gen(function* () {
            const skillPath = path.join(config.baseDir, `${name}.md`);
            yield* fs.writeFileString(skillPath, `---\nname: ${name}\ndescription: Fixture\n---\n`);
            return { name, path: skillPath, enabled: true };
          }),
      );
      const transport = {
        type: "http",
        url: "https://notes.example.test/mcp",
        headers: [],
      } as const;
      const runtime = harness(config, {
        providerSkills: skills,
        settings: {
          disabledSkills: ["forbidden"],
          mcpServers: Object.fromEntries(
            ["Atlas", "Boreal", "Cetus", "forbidden", "thread-disabled"].map((name) => [
              name.toLowerCase(),
              { enabled: true, transport },
            ]),
          ),
          projectSettingsOverrides: {
            [ProjectId.make("authority-history")]: {
              mcpServers: { forbidden: { enabled: false, transport } },
            },
          },
        },
        adapters: ([0, 1] as const).map((index) => {
          const adapter = scripted(index, config.baseDir, turns);
          return {
            ...adapter,
            openSession: (input: ProviderAdapter.ProviderAdapterOpenSessionInput) =>
              adapter
                .openSession(input)
                .pipe(Effect.tap(() => Effect.sync(() => opens.push(input)))),
          };
        }),
      });
      const persisted = yield* Effect.gen(function* () {
        const bots = yield* getBots;
        const identity = yield* ServerEnvironment.ServerEnvironmentIdentity;
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        const threads = yield* ThreadManagementService.ThreadManagementService;
        const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
        const { threadId } = yield* launchOrdinaryThread("authority-history", checkout);
        yield* orchestrator.dispatch({
          type: "thread.tool-overrides.set",
          commandId: CommandId.make("set-pre-assignment-tool-restrictions"),
          threadId,
          toolOverrides: {
            skills: { "THREAD-DISABLED": false },
            mcpServers: { "thread-disabled": false },
          },
        });
        const { projectId } = (yield* orchestrator.getThreadShell(threadId))!;
        const host = yield* identity.getEnvironmentId;
        const create = Effect.fnUntraced(function* (name: string, index: 0 | 1) {
          const result = yield* bots.create({
            ...botInput(host, name),
            workspaceMode: "project",
            projectId,
            defaultModelSelection: models[index],
            permissionCeiling: name === "Boreal" ? "full-access" : "read-only",
            soul: `${name} private instructions`,
            enabledSkills: [name, "forbidden", "thread-disabled"],
            enabledMcpServers: [name.toLowerCase(), "thread-disabled"],
          });
          const memory = { botId: result.bot.id, path: "MEMORY.md" } as const;
          const { currentRevision } = yield* bots.readMemoryFile(memory);
          yield* bots.writeMemoryFile({
            ...memory,
            expectedRevision: currentRevision,
            content: `${name} private memory`,
          });
          return result;
        });
        const { bot: a } = yield* create("Atlas", 0);
        const { bot: b } = yield* create("Boreal", 0);
        const { bot: c } = yield* create("Cetus", 1);
        const { bot: isolated } = yield* bots.create(botInput(host, "Isolated"));
        const key = BotClientRequestId.make;
        const preview = (botId: BotId) =>
          bots
            .listEligibleBotsForProject({ threadId })
            .pipe(
              Effect.map(({ eligibleBots }) => eligibleBots.find((bot) => bot.botId === botId)!),
            );
        const initial = yield* bots.listEligibleBotsForProject({ threadId });
        expect(initial).toMatchObject({
          projectId,
          authorityEpoch: 0,
          busyReasonCode: null,
          eligibilityReasonCode: null,
          assignment: null,
        });
        expect(new Set(initial.eligibleBots.map(({ botId }) => botId))).toEqual(
          new Set([a.id, b.id, c.id]),
        );
        const clients = yield* Effect.forEach(["local", "peer"], () =>
          Effect.gen(function* () {
            const events = yield* Queue.unbounded<BotIndexEvent>();
            const client = yield* RpcTest.makeClient(Y3BotsRpcGroup);
            yield* client[rpc.subscribeIndex]({}).pipe(
              Stream.filter(
                (event) => event.type === "snapshot" || event.authorityChanges !== undefined,
              ),
              Stream.runForEach((event) => Queue.offer(events, event)),
              Effect.forkScoped,
            );
            expect(yield* Queue.take(events)).toMatchObject({
              type: "snapshot",
              revision: (yield* bots.list()).revision,
            });
            return events;
          }),
        );
        const nextDelta = Effect.fnUntraced(function* (
          result: { authorityEpoch: number; assignment: unknown },
          fromRevision: number,
        ) {
          for (const events of clients)
            expect(yield* Queue.take(events)).toMatchObject({
              type: "delta",
              fromRevision,
              revision: fromRevision + 1,
              authorityChanges: [result],
            });
        });
        const send = (text: string, expectedAuthorityEpoch: number) =>
          threads.dispatch(
            nativeMessage(
              threadId,
              `authority-message-${turns.length}`,
              text,
              undefined,
              expectedAuthorityEpoch,
            ),
          );
        const finish = Effect.fnUntraced(function* (
          started: McpToolkitSupport.ScriptedStartedTurn,
        ) {
          const cursor = yield* orchestrator.getThreadEventSequence(threadId);
          yield* finishTurn(started, `reply-${started.turn.runOrdinal}`);
          yield* waitFor(
            threadId,
            cursor,
            (event) =>
              event.type === "run.updated" &&
              event.payload.id === started.turn.runId &&
              event.payload.status === "completed",
          );
          yield* worker.drain();
        });
        const assign = {
          threadId,
          botId: a.id,
          clientRequestId: key("assign-a"),
          expectedAuthorityEpoch: 0,
          expectedConfirmationVersion: (yield* preview(a.id)).confirmationVersion,
        };
        yield* expectCode(bots.assignThread({ ...assign, botId: isolated.id }), "forbidden");
        yield* expectCode(
          bots.assignThread({ ...assign, expectedConfirmationVersion: "stale" }),
          "confirmation_mismatch",
        );
        yield* send("ordinary-history-marker", 0);
        yield* worker.drain();
        expect((yield* bots.listEligibleBotsForProject({ threadId })).busyReasonCode).toBe(
          "turn_active",
        );
        yield* expectCode(bots.assignThread(assign), "conflict");
        const ordinary = turns[0]!.turn;
        const approval = yield* emitRequest(
          turns[0]!,
          "command",
          ordinary!.providerThread.providerSessionId!,
        );
        yield* waitFor(
          threadId,
          0,
          (event) => event.type === "runtime-request.updated" && event.payload.id === approval,
        );
        expect((yield* bots.listEligibleBotsForProject({ threadId })).busyReasonCode).toBe(
          "runtime_request_pending",
        );
        yield* expectCode(bots.assignThread(assign), "conflict");
        yield* finish(turns[0]!);
        const beforeAssign = (yield* bots.list()).revision;
        let authority = yield* bots.assignThread(assign);
        yield* nextDelta(authority, beforeAssign);
        const afterAssign = yield* bots.list();
        expect(afterAssign.bots.find(({ id }) => id === a.id)).toMatchObject({
          latestMessagePreview: null,
          latestActivityAt: null,
        });
        expect(yield* bots.assignThread(assign)).toEqual(authority);
        const assignedChat = { botId: a.id, chatId: authority.assignment!.chatId };
        const assignedPreview = yield* bots.previewDeleteChat(assignedChat);
        expect(assignedPreview.disposition).toBe("assigned_unassign_only");
        yield* expectCode(
          bots.deleteChat({
            ...assignedChat,
            clientRequestId: key("delete-assigned"),
            impactVersion: assignedPreview.impactVersion,
          }),
          "invalid_transition",
        );
        expect(
          yield* orchestrator
            .dispatch({
              type: "thread.metadata.update",
              commandId: CommandId.make("reject-assigned-workspace-rebind"),
              threadId,
              worktreePath: config.baseDir,
            })
            .pipe(Effect.result),
        ).toMatchObject({ _tag: "Failure" });
        yield* expectCode(bots.assignThread({ ...assign, botId: b.id }), "conflict");
        expect((yield* bots.list()).revision).toBe(afterAssign.revision);
        const oldApproval = {
          type: "runtime-request.respond",
          commandId: CommandId.make("stale-authority-approval"),
          threadId,
          requestId: approval,
          decision: "accept",
          expectedAuthorityEpoch: 0,
        } as const;
        expect(
          yield* threads
            .dispatch(
              ThreadManagementService.withCreationProvenance(oldApproval, {
                createdBy: "user",
                creationSource: "web",
              }),
            )
            .pipe(Effect.result),
        ).toMatchObject({ _tag: "Failure" });
        const sessionIds = new Set([ordinary!.providerThread.providerSessionId]);
        const mcp = yield* McpProviderSessions.McpProviderSessions;
        let turnIndex = 1;
        const verifyTurns = Effect.fnUntraced(function* (
          name: string,
          index: 0 | 1,
          epoch: number,
        ) {
          yield* send(`new-authority-${epoch}`, epoch);
          yield* worker.drain();
          const first = turns[turnIndex++]!;
          if (name)
            expect(
              (yield* bots.list()).bots.find((bot) => bot.name === name)?.latestMessagePreview,
            ).toBe(`new-authority-${epoch}`);
          expect(first.turn.modelSelection).toEqual(BotBridge.toModelSelection(models[index]));
          const sessionId = first.turn.providerThread.providerSessionId;
          expect(sessionId).not.toBeNull();
          expect(sessionIds.has(sessionId), `session reused at epoch ${epoch}`).toBe(false);
          sessionIds.add(sessionId);
          const open = opens.find(({ providerSessionId }) => providerSessionId === sessionId);
          expect(open).toBeDefined();
          expect(open?.initialNativeThreadId).toBeUndefined();
          expect(open?.resumeFromSession).toBeUndefined();
          expect(open?.botPolicy?.ceiling).toBe(
            name === "Boreal" ? "approval-required" : name ? "read-only" : undefined,
          );
          if (name) {
            expect(open?.botPolicy?.skills.map(({ name }) => name)).toEqual([name]);
            expect((yield* mcp.read(threadId))?.tools?.servers.map(({ name }) => name)).toEqual([
              name.toLowerCase(),
            ]);
          }
          expect(first.turn.message.text).toContain("ordinary-history-marker");
          expect(first.turn.message.text.match(/ordinary-history-marker/g)).toHaveLength(1);
          const prompt = JSON.stringify({
            message: first.turn.message,
            context: first.turn.appContext,
          });
          if (name) {
            expect(prompt).toContain(`${name} private instructions`);
            expect(prompt).toContain(`${name} private memory`);
          }
          for (const other of ["Atlas", "Boreal", "Cetus"].filter((other) => other !== name)) {
            expect(prompt).not.toContain(`${other} private instructions`);
            expect(prompt).not.toContain(`${other} private memory`);
          }
          yield* finish(first);
          yield* send(`follow-up-${epoch}`, epoch);
          yield* worker.drain();
          const second = turns[turnIndex++]!;
          expect(second.turn.providerThread.providerSessionId).toBe(sessionId);
          expect(second.turn.message.text).not.toContain("ordinary-history-marker");
          yield* finish(second);
        });
        yield* verifyTurns(a.name, 0, authority.authorityEpoch);
        for (const [bot, index] of [
          [b, 0],
          [a, 0],
          [c, 1],
        ] as const) {
          const revision = (yield* bots.list()).revision;
          const sendId = CommandId.make(`racing-transfer-${authority.authorityEpoch}`);
          const sendGate = yield* pauseAuthorityAdmission(sendId);
          const racedSend = yield* threads
            .dispatch(
              nativeMessage(threadId, sendId, undefined, undefined, authority.authorityEpoch),
            )
            .pipe(Effect.result, Effect.forkScoped);
          yield* sendGate.entered;
          authority = yield* bots.transferThread({
            threadId,
            targetBotId: bot.id,
            clientRequestId: key(`transfer-${authority.authorityEpoch}`),
            expectedAuthorityEpoch: authority.authorityEpoch,
            expectedChatId: authority.assignment!.chatId,
            expectedConfirmationVersion: (yield* preview(bot.id)).confirmationVersion,
          });
          yield* sendGate.resume;
          expect(yield* Fiber.join(racedSend)).toMatchObject({
            _tag: "Failure",
            failure: { cause: { code: "conflict" } },
          });
          yield* nextDelta(authority, revision);
          expect(
            (yield* bots.list()).bots.find(({ id }) => id === bot.id)?.latestMessagePreview,
          ).toBeNull();
          yield* verifyTurns(bot.name, index, authority.authorityEpoch);
        }
        yield* send("awaiting-approval-at-unassign", authority.authorityEpoch);
        yield* worker.drain();
        const last = turns[turnIndex++]!;
        const requestId = yield* emitRequest(
          last,
          "command",
          last.turn.providerThread.providerSessionId!,
        );
        yield* waitFor(
          threadId,
          0,
          (event) => event.type === "runtime-request.updated" && event.payload.id === requestId,
        );
        const approvalId = CommandId.make("racing-unassign-approval");
        const approvalGate = yield* pauseAuthorityAdmission(approvalId);
        const racedApproval = yield* threads
          .dispatch(
            ThreadManagementService.withCreationProvenance(
              {
                ...oldApproval,
                commandId: approvalId,
                requestId,
                decision: "decline",
                expectedAuthorityEpoch: authority.authorityEpoch,
              },
              { createdBy: "user", creationSource: "web" },
            ),
          )
          .pipe(Effect.result, Effect.forkScoped);
        expect(yield* Effect.race(approvalGate.entered, Fiber.join(racedApproval))).toBeUndefined();
        const unassign = {
          threadId,
          clientRequestId: key("unassign"),
          expectedChatId: authority.assignment!.chatId,
          expectedAuthorityEpoch: authority.authorityEpoch,
        };
        yield* expectCode(bots.unassignThread(unassign), "conflict");
        yield* finish(last);
        const projects = yield* ProjectService.ProjectService;
        yield* projects.update({
          projectId,
          commandId: CommandId.make("archive-assigned-project"),
          archived: true,
        });
        expect(yield* bots.listEligibleBotsForProject({ threadId })).toMatchObject({
          busyReasonCode: null,
          eligibilityReasonCode: "inactive_project",
          eligibleBots: [],
        });
        const revision = (yield* bots.list()).revision;
        const ordinaryAgain = yield* bots.unassignThread(unassign);
        yield* projects.update({
          projectId,
          commandId: CommandId.make("unarchive-assigned-project"),
          archived: false,
        });
        yield* approvalGate.resume;
        expect(yield* Fiber.join(racedApproval)).toMatchObject({
          _tag: "Failure",
          failure: { cause: { code: "conflict" } },
        });
        yield* nextDelta(ordinaryAgain, revision);
        yield* verifyTurns("", 0, ordinaryAgain.authorityEpoch);
        const assignedAgain = yield* bots.assignThread({
          ...assign,
          clientRequestId: key("assign-before-restart"),
          expectedAuthorityEpoch: ordinaryAgain.authorityEpoch,
          expectedConfirmationVersion: (yield* preview(a.id)).confirmationVersion,
        });
        return { threadId, assign, assignedAgain };
      }).pipe(Effect.provide(runtime.layer), Effect.scoped);
      yield* Effect.gen(function* () {
        const bots = yield* getBots;
        const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
        const recovery = yield* ProviderRuntimeRecoveryService.ProviderRuntimeRecoveryService;
        yield* recovery.recover;
        expect(
          yield* bots.listEligibleBotsForProject({ threadId: persisted.threadId }),
        ).toMatchObject(persisted.assignedAgain);
        expect(yield* bots.assignThread(persisted.assign)).toMatchObject({ authorityEpoch: 1 });
        expect((yield* bots.list()).assignments).toEqual([persisted.assignedAgain.assignment]);
        const threads = yield* ThreadManagementService.ThreadManagementService;
        const restartId = "after-authority-restart";
        yield* threads.dispatch(
          nativeMessage(
            persisted.threadId,
            restartId,
            undefined,
            undefined,
            persisted.assignedAgain.authorityEpoch,
          ),
        );
        yield* worker.drain();
        const restarted = turns.at(-1)!;
        expect(restarted.turn.message.messageId).toBe(restartId);
        expect(restarted.turn.message.text).toContain("ordinary-history-marker");
        expect(restarted.turn.appThread.authorityEpoch).toBe(
          persisted.assignedAgain.authorityEpoch,
        );
        yield* finishTurn(restarted, "Restarted correctly");
        yield* waitFor(
          persisted.threadId,
          0,
          (event) =>
            event.type === "run.updated" &&
            event.payload.id === restarted.turn.runId &&
            event.payload.status === "completed",
        );
        yield* worker.drain();
      }).pipe(Effect.provide(runtime.layer), Effect.scoped);
      yield* Effect.gen(function* () {
        const bridge = yield* BotBridge.BotExecutionBridge;
        const threads = yield* ThreadManagementService.ThreadManagementService;
        expect(yield* bridge.ownsThread(persisted.threadId)).toBe(true);
        expect(yield* bridge.authorityEpoch(persisted.threadId)).toBe(
          persisted.assignedAgain.authorityEpoch,
        );
        expect(
          yield* threads
            .dispatch(
              nativeMessage(
                persisted.threadId,
                "disabled-assigned-send",
                undefined,
                undefined,
                persisted.assignedAgain.authorityEpoch,
              ),
            )
            .pipe(Effect.result),
        ).toMatchObject({ _tag: "Failure", failure: { cause: { code: "disabled" } } });
      }).pipe(Effect.provide(harness({ ...config, botsEnabled: false }).layer), Effect.scoped);
    }).pipe(Effect.provide(node)),
);

it.effect("isolates a queued fresh Bot turn from another live session and guards its project", () =>
  Effect.gen(function* () {
    const config = yield* makeConfig;
    const turns: McpToolkitSupport.ScriptedStartedTurn[] = [];
    const runtime = harness(config, { adapters: [scripted(0, config.baseDir, turns)] });
    const detached = yield* Effect.gen(function* () {
      const bots = yield* getBots;
      const projects = yield* ProjectService.ProjectService;
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const threads = yield* ThreadManagementService.ThreadManagementService;
      const launch = yield* ThreadLaunchService.ThreadLaunchService;
      const effects = yield* EffectWorker.OrchestrationEffectWorkerV2;
      const sessions = yield* ProviderSessionManager.ProviderSessionManagerV2;
      const identity = yield* ServerEnvironment.ServerEnvironmentIdentity;
      const { threadId } = yield* launchOrdinaryThread("queued-fresh-authority");
      const { projectId } = (yield* orchestrator.getThreadShell(threadId))!;
      const sibling = ThreadId.make("active-ordinary-sibling");
      yield* launch.launch({
        threadId: sibling,
        projectId,
        commandId: CommandId.make(sibling),
        title: "Sibling",
        modelSelection: BotBridge.toModelSelection(models[0]),
        runtimeMode: "approval-required",
        interactionMode: "default",
        workspaceStrategy: { type: "root" },
        createdBy: "user",
        creationSource: "web",
      });
      yield* threads.dispatch(nativeMessage(sibling, "ordinary-keep-live"));
      yield* effects.drain();
      const ordinaryTurn = turns[0]!;
      const ordinarySession = ordinaryTurn.turn.providerThread.providerSessionId!;
      const finish = Effect.fnUntraced(function* (started: McpToolkitSupport.ScriptedStartedTurn) {
        yield* finishTurn(started, "Completed fixture turn");
        yield* waitFor(
          started.turn.threadId,
          0,
          (event) =>
            event.type === "run.updated" &&
            event.payload.id === started.turn.runId &&
            event.payload.status === "completed",
        );
        yield* effects.drain();
      });
      const { bot } = yield* bots.create({
        ...botInput(yield* identity.getEnvironmentId),
        workspaceMode: "project",
        projectId,
      });
      const {
        eligibleBots: [preview],
      } = yield* bots.listEligibleBotsForProject({ threadId });
      const assignment = yield* bots.assignThread({
        threadId,
        botId: bot.id,
        clientRequestId: BotClientRequestId.make("assign-fresh-queue"),
        expectedAuthorityEpoch: 0,
        expectedConfirmationVersion: preview!.confirmationVersion,
      });
      expect(
        yield* projects
          .delete({ projectId, commandId: CommandId.make("delete-assigned-project"), force: true })
          .pipe(Effect.result),
      ).toMatchObject({ _tag: "Failure", failure: { _tag: "ProjectInvalidError" } });
      expect((yield* orchestrator.getThreadRecords(sibling, [])).thread.deletedAt).toBeNull();
      expect((yield* orchestrator.getThreadRecords(threadId, [])).thread.deletedAt).toBeNull();
      yield* threads.dispatch(nativeMessage(threadId, "bot-first", undefined, undefined, 1));
      yield* effects.drain();
      const first = turns[1]!;
      yield* threads.dispatch(nativeMessage(threadId, "bot-fresh", undefined, undefined, 1, true));
      const { runs } = yield* orchestrator.getThreadRecords(threadId, ["runs"]);
      expect(runs.find(({ userMessageId }) => userMessageId === "bot-fresh")?.status).toBe(
        "queued",
      );
      yield* finish(first);
      yield* orchestrator.resumeQueuedRuns;
      yield* effects.drain();
      const fresh = turns[2]!;
      expect(fresh.turn.message.messageId).toBe("bot-fresh");
      const freshSession = fresh.turn.providerThread.providerSessionId!;
      expect(freshSession).not.toBe(ordinarySession);
      expect(yield* sessions.isLive(ordinarySession)).toBe(true);
      yield* finish(ordinaryTurn);
      expect(yield* sessions.isLive(freshSession)).toBe(true);
      yield* finish(fresh);
      yield* bots.unassignThread({
        threadId,
        clientRequestId: BotClientRequestId.make("detach-fresh-queue"),
        expectedChatId: assignment.assignment!.chatId,
        expectedAuthorityEpoch: 1,
      });
      return threadId;
    }).pipe(Effect.provide(runtime.layer), Effect.scoped);
    yield* Effect.gen(function* () {
      const bridge = yield* BotBridge.BotExecutionBridge;
      const threads = yield* ThreadManagementService.ThreadManagementService;
      yield* expectCode(
        bridge.beforeDispatch(nativeMessage(detached, "disabled-stale", undefined, undefined, 1)),
        "conflict",
      );
      yield* threads.dispatch(nativeMessage(detached, "disabled-current", undefined, undefined, 2));
    }).pipe(Effect.provide(harness({ ...config, botsEnabled: false }).layer), Effect.scoped);
  }).pipe(Effect.provide(node)),
);

it.effect(
  "completes a delegated Worker after origin reassignment and preserves the origin on Bot deletion",
  () =>
    Effect.gen(function* () {
      const config = yield* makeConfig;
      const turns: McpToolkitSupport.ScriptedStartedTurn[] = [];
      const runtime = harness(config, {
        active: true,
        adapters: [
          scripted(0, config.baseDir, turns, ({ providerTurnId }) =>
            Effect.gen(function* () {
              const { turn, events } = turns.find(
                ({ turn }) => `provider-turn:${turn.attemptId}` === providerTurnId,
              )!;
              yield* Queue.offer(events, {
                type: "turn.terminal",
                driver: turn.providerThread.driver,
                providerThreadId: turn.providerThread.id,
                providerTurnId,
                runOrdinal: turn.runOrdinal,
                status: "interrupted",
                failure: null,
                threadDisposition: "reusable",
              });
            }),
          ),
        ],
      });
      yield* Effect.gen(function* () {
        const bots = yield* getBots;
        const identity = yield* ServerEnvironment.ServerEnvironmentIdentity;
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        const threads = yield* ThreadManagementService.ThreadManagementService;
        const tracker = yield* WorktreeSetupTracker.WorktreeSetupTracker;
        const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
        const bridge = yield* BotBridge.BotExecutionBridge;
        const launch = yield* ThreadLaunchService.ThreadLaunchService;
        const project = yield* initGitProject("preserved-origin-project");
        const threadId = ThreadId.make("preserved-ordinary-origin");
        yield* launch.launch({
          commandId: CommandId.make("launch-preserved-origin"),
          threadId,
          projectId: project.id,
          title: "Ordinary project work",
          modelSelection: BotBridge.toModelSelection(models[0]),
          runtimeMode: "approval-required",
          interactionMode: "default",
          workspaceStrategy: { type: "worktree", baseRef: "main", branch: "preserved-origin" },
          createdBy: "user",
          creationSource: "web",
        });
        yield* tracker.awaitWorkspaceRelease(threadId);
        const url = "https://github.com/example/origin/pull/8";
        yield* orchestrator.dispatch({
          type: "thread.pull-request.link",
          commandId: CommandId.make("origin-pr"),
          threadId,
          host: "github.com",
          repository: "example/origin",
          number: 8,
          url,
          source: "manual",
        });
        const {
          bot,
          chats: [home],
        } = yield* bots.create({
          ...botInput(yield* identity.getEnvironmentId),
          workspaceMode: "project",
          projectId: project.id,
          permissionCeiling: "approval-required",
        });
        const job = yield* bots.createChat({ botId: bot.id, title: "Job" });
        const finish = Effect.fnUntraced(function* (
          started: McpToolkitSupport.ScriptedStartedTurn,
        ) {
          yield* finishTurn(started, "Finished fixture work");
          yield* waitFor(
            started.turn.threadId,
            0,
            (event) =>
              event.type === "run.updated" &&
              event.payload.id === started.turn.runId &&
              event.payload.status === "completed",
          );
          yield* worker.drain();
        });
        for (const id of ["ordinary-first", "ordinary-second", "ordinary-third"]) {
          yield* threads.dispatch(nativeMessage(threadId, id));
          yield* worker.drain();
          yield* finish(turns.at(-1)!);
        }
        const assign = Effect.fnUntraced(function* (
          request: string,
          expectedAuthorityEpoch: number,
        ) {
          const eligible = yield* bots.listEligibleBotsForProject({ threadId });
          return yield* bots.assignThread({
            threadId,
            botId: bot.id,
            clientRequestId: BotClientRequestId.make(request),
            expectedAuthorityEpoch,
            expectedConfirmationVersion: eligible.eligibleBots[0]!.confirmationVersion,
          });
        });
        const first = yield* assign("assign-worker-origin", 0);
        yield* worker.drain();
        const ordinary = yield* bots.unassignThread({
          threadId,
          clientRequestId: BotClientRequestId.make("unassign-worker-origin"),
          expectedChatId: first.assignment!.chatId,
          expectedAuthorityEpoch: first.authorityEpoch,
        });
        yield* worker.drain();
        const assignment = yield* assign("reassign-worker-origin", ordinary.authorityEpoch);
        expect(assignment.assignment!.chatId).not.toBe(first.assignment!.chatId);
        expect((yield* orchestrator.getThreadRecords(threadId, ["runs"])).thread).toMatchObject({
          authorityProviderBoundary: 4,
          authorityEpoch: assignment.authorityEpoch,
        });
        yield* threads.dispatch(
          nativeMessage(
            threadId,
            "coordinate-worker",
            undefined,
            undefined,
            assignment.authorityEpoch,
          ),
        );
        yield* worker.drain();
        const parent = turns.at(-1)!;
        expect(parent.turn.message.messageId).toBe("coordinate-worker");
        const client = yield* RpcTest.makeClient(Y3BotsRpcGroup);
        const child = yield* client[rpc.delegateWorker]({
          botId: bot.id,
          chatId: assignment.assignment!.chatId,
          clientRequestId: BotClientRequestId.make("delegate-from-assigned"),
          projectId: project.id,
          title: "Worker",
          prompt: "Inspect the checkout",
          modelSelection: models[0],
        });
        const childThreadId = child.workerThreadId!;
        expect(child).toMatchObject({
          botId: bot.id,
          chatId: assignment.assignment!.chatId,
          originThreadId: threadId,
        });
        yield* tracker.awaitWorkspaceRelease(childThreadId);
        yield* runtime.tick;
        yield* worker.drain();
        const childRecords = yield* orchestrator.getThreadRecords(childThreadId, ["runs"]);
        expect(childRecords.runs).toHaveLength(1);
        expect(childRecords.runs[0]).toMatchObject({ ordinal: 1, status: "running" });
        expect(childRecords.thread.authorityProviderBoundary).toBeUndefined();
        expect(childRecords.thread.authorityEpoch).toBeUndefined();
        expect(childRecords.thread.handoff).toBeUndefined();
        const childTurn = turns.find(({ turn }) => turn.runId === childRecords.runs[0]!.id)!;
        expect(childTurn.turn.threadId).toBe(childThreadId);
        expect(childTurn.turn.providerThread.providerSessionId).not.toBe(
          parent.turn.providerThread.providerSessionId,
        );
        yield* finish(parent);
        yield* finish(childTurn);
        yield* waitFor(
          threadId,
          0,
          (event) =>
            event.type === "message.updated" &&
            event.payload.delegatedCompletion?.taskIds.includes(child.taskId!) === true,
        );
        yield* worker.drain();
        yield* finish(turns.filter(({ turn }) => turn.threadId === threadId).at(-1)!);
        yield* waitFor(
          threadId,
          0,
          (event) =>
            event.type === "subagent.updated" &&
            event.payload.id === child.taskId &&
            event.payload.completionDelivery?.state === "delivered",
        );
        yield* worker.drain();
        yield* runtime.tick;
        expect(
          (yield* bots.get({ botId: bot.id })).workers.find(({ id }) => id === child.id),
        ).toMatchObject({ status: "completed" });
        const { bot: nextBot } = yield* bots.create({
          ...botInput(yield* identity.getEnvironmentId, "Transfer target"),
          workspaceMode: "project",
          projectId: project.id,
        });
        const preview = (yield* bots.listEligibleBotsForProject({ threadId })).eligibleBots.find(
          ({ botId }) => botId === nextBot.id,
        )!;
        yield* threads.dispatch(nativeMessage(childThreadId, "active-worker-followup"));
        yield* worker.drain();
        const activeFollowup = turns.at(-1)!;
        expect(activeFollowup.turn.threadId).toBe(childThreadId);
        expect(activeFollowup.turn.message.messageId).toBe("active-worker-followup");
        const detachInput = {
          threadId,
          expectedChatId: assignment.assignment!.chatId,
          expectedAuthorityEpoch: assignment.authorityEpoch,
        };
        yield* expectCode(
          bots.unassignThread({
            ...detachInput,
            clientRequestId: BotClientRequestId.make("busy-worker-unassign"),
          }),
          "conflict",
        );
        yield* expectCode(
          bots.transferThread({
            ...detachInput,
            clientRequestId: BotClientRequestId.make("busy-worker-transfer"),
            targetBotId: nextBot.id,
            expectedConfirmationVersion: preview.confirmationVersion,
          }),
          "conflict",
        );
        expect((yield* bots.list()).assignments).toEqual([assignment.assignment]);
        yield* finish(activeFollowup);
        yield* runtime.tick;
        yield* threads.dispatch(
          nativeMessage(
            threadId,
            "active-assigned-on-delete",
            undefined,
            undefined,
            assignment.authorityEpoch,
          ),
        );
        yield* worker.drain();
        const activeAssigned = turns.at(-1)!;
        expect(activeAssigned.turn.threadId).toBe(threadId);
        const before = yield* orchestrator.getThreadRecords(threadId, ["messages"]);
        expect(before.thread).toMatchObject({
          id: threadId,
          branch: expect.any(String),
          worktreePath: expect.any(String),
          pullRequests: [expect.objectContaining({ url })],
        });
        const clients = yield* Effect.forEach(["local", "peer"], () =>
          Effect.gen(function* () {
            const events = yield* Queue.unbounded<BotIndexEvent>();
            const client = yield* RpcTest.makeClient(Y3BotsRpcGroup);
            yield* client[rpc.subscribeIndex]({}).pipe(
              Stream.runForEach((event) => Queue.offer(events, event)),
              Effect.forkScoped,
            );
            expect(yield* Queue.take(events)).toMatchObject({
              type: "snapshot",
              assignments: [assignment.assignment],
            });
            return events;
          }),
        );
        const sendId = CommandId.make("racing-delete-send");
        const gate = yield* pauseAuthorityAdmission(sendId);
        const send = yield* threads
          .dispatch(
            nativeMessage(threadId, sendId, undefined, undefined, assignment.authorityEpoch),
          )
          .pipe(Effect.result, Effect.forkScoped);
        expect(yield* Effect.race(gate.entered, Fiber.join(send))).toBeUndefined();
        const beforeDelete = yield* orchestrator.getThreadEventSequence(threadId);
        const deletion = yield* bots
          .remove({ botId: bot.id, confirmName: bot.name })
          .pipe(Effect.forkScoped);
        yield* waitFor(
          threadId,
          beforeDelete,
          (event) =>
            event.type === "turn-item.updated" && event.payload.type === "run_interrupt_request",
        );
        yield* worker.drain();
        const { report } = yield* Fiber.join(deletion);
        yield* gate.resume;
        expect(report).toMatchObject({ status: "completed", lastError: null });
        expect(yield* Fiber.join(send)).toMatchObject({
          _tag: "Failure",
          failure: { cause: { code: "conflict" } },
        });
        for (const events of clients) {
          expect(yield* Queue.take(events)).toMatchObject({
            type: "delta",
            removed: [bot.id],
            authorityChanges: [
              { threadId, authorityEpoch: assignment.authorityEpoch + 1, assignment: null },
            ],
          });
        }
        const after = yield* orchestrator.getThreadRecords(threadId, ["messages", "runs"]);
        expect(after.messages).toEqual(before.messages);
        expect(after.runs.find(({ id }) => id === activeAssigned.turn.runId)?.status).toBe(
          "interrupted",
        );
        expect(after.thread.runtimeMode).toBe("approval-required");
        expect(after.thread).toMatchObject({
          id: threadId,
          branch: before.thread.branch,
          worktreePath: before.thread.worktreePath,
          pullRequests: before.thread.pullRequests,
        });
        expect(yield* bridge.isThreadDeleted(threadId)).toBe(false);
        for (const id of [home!.threadId, job.threadId, childThreadId])
          expect(yield* bridge.isThreadDeleted(id)).toBe(true);
        yield* threads.dispatch(
          nativeMessage(
            threadId,
            "ordinary-after-bot-delete",
            undefined,
            undefined,
            assignment.authorityEpoch + 1,
          ),
        );
        yield* worker.drain();
        expect(turns.at(-1)?.turn).toMatchObject({
          threadId,
          message: { messageId: "ordinary-after-bot-delete" },
        });
      }).pipe(Effect.provide(runtime.layer), Effect.scoped);
    }).pipe(Effect.provide(node)),
);

it.live.each(["bot", "job"] as const)(
  "reclaims only safe worktrees and keeps preview-preserved ones when deleting a %s",
  (scope) =>
    Effect.gen(function* () {
      const config = yield* makeConfig;
      const hostFs = yield* FileSystem.FileSystem;
      const hostPath = yield* Path.Path;
      let onQuarantine: ((held: string) => Effect.Effect<void>) | undefined;
      const runtime = harness(config, {
        ptyAdapter: {
          spawn: () =>
            Effect.succeed({
              pid: 999_999,
              write: () => undefined,
              resize: () => undefined,
              kill: () => undefined,
              onData: () => () => undefined,
              onExit: () => () => undefined,
            }),
        },
        fileSystem: {
          ...hostFs,
          readDirectory: (dir, options) =>
            hostFs
              .readDirectory(dir, options)
              .pipe(
                Effect.tap(() =>
                  hostPath.basename(dir) === "quarantine-race" &&
                  hostPath.basename(hostPath.dirname(dir)).startsWith(".y3-worktree-removal-")
                    ? (onQuarantine?.(dir) ?? Effect.void)
                    : Effect.void,
                ),
              ),
        },
      });
      yield* Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const sql = yield* SqlClient.SqlClient;
        const git = yield* GitVcsDriver.GitVcsDriver;
        const bots = yield* getBots;
        const identity = yield* ServerEnvironment.ServerEnvironmentIdentity;
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        const projections = yield* ProjectionStore.ProjectionStoreV2;
        const sink = yield* EventSink.EventSinkV2;
        const root = yield* fs.realPath(config.baseDir);
        const project = yield* initGitProject("deletion-worktree-matrix");
        const repo = yield* fs.realPath(project.workspaceRoot);
        const remote = path.join(root, "remote.git");
        const worktreeRoot = path.join(root, "worktrees");
        yield* fs.makeDirectory(worktreeRoot, { recursive: true });
        const run = (cwd: string, ...args: string[]) =>
          git.execute({ operation: "test.deletion", cwd, args });
        const commit = (cwd: string, message: string) =>
          run(
            cwd,
            "-c",
            "user.name=Bot Test",
            "-c",
            "user.email=bot@example.test",
            "-c",
            "commit.gpgsign=false",
            "-c",
            "core.hooksPath=/dev/null",
            "commit",
            "--allow-empty",
            "-m",
            message,
          );
        yield* run(root, "init", "--bare", "-b", "main", remote);
        yield* run(repo, "remote", "add", "origin", remote);
        yield* fs.writeFileString(path.join(repo, ".gitattributes"), "README.md filter=fixture\n");
        yield* fs.writeFileString(path.join(repo, ".gitignore"), "local-secret\n");
        yield* run(repo, "add", ".gitattributes", ".gitignore");
        yield* commit(repo, "Track fixture attributes");
        yield* run(repo, "push", "-u", "origin", "main");
        yield* run(repo, "symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main");
        const { bot } = yield* bots.create({
          ...botInput(yield* identity.getEnvironmentId),
          authorizedProjectIds: [project.id],
        });
        const cases = [
          "clean",
          ...(scope === "job" ? ["terminal-reference" as const] : []),
          "dirty",
          "ahead",
          "no-upstream",
          "unmerged",
          "linked-pr",
          "open-pr",
          "closed-pr",
          "shared",
          "quarantine-race",
          "locked",
          "nested-home",
        ] as const;
        const home = path.join(root, "bots", bot.id);
        const bindCheckout = Effect.fnUntraced(function* (
          owner: BotRecord,
          branch: string,
          cwd: string,
        ) {
          const chat = yield* bots.createChat({
            botId: owner.id,
            projectId: project.id,
            title: branch,
          });
          const occurredAt = yield* DateTime.now;
          const thread = yield* projections.getThread(chat.threadId);
          yield* sink.write({
            events: [
              {
                type: "thread.metadata-updated",
                id: EventId.make(`bind:${chat.threadId}`),
                threadId: chat.threadId,
                occurredAt,
                payload: { ...thread, updatedAt: occurredAt, branch, worktreePath: cwd },
              },
            ],
          });
          yield* sql`INSERT INTO y3_bot_owned_worktrees
          (worktree_path, bot_id, project_id, chat_id, thread_id, created_at, directory_identity)
          VALUES (${cwd}, ${owner.id}, ${project.id}, ${chat.id}, ${chat.threadId}, ${owner.createdAt},
            ${directoryIdentity(cwd, branch === "nested-home" ? home : worktreeRoot)})`;
          return chat;
        });
        const rows = yield* Effect.forEach(cases, (branch) =>
          Effect.gen(function* () {
            const cwd = path.join(
              branch === "nested-home" ? path.join(home, "workspace") : worktreeRoot,
              branch,
            );
            yield* run(repo, "worktree", "add", "--no-track", "-b", branch, cwd, "main");
            if (branch === "unmerged") yield* commit(cwd, "Not merged to main");
            if (branch !== "no-upstream") yield* run(cwd, "push", "-u", "origin", branch);
            if (branch === "dirty" || branch === "shared")
              yield* fs.writeFileString(path.join(cwd, "README.md"), "keep this tracked change");
            if (branch === "ahead") yield* commit(cwd, "Not pushed");
            if (branch === "locked") yield* run(repo, "worktree", "lock", cwd);
            const chat = yield* bindCheckout(bot, branch, cwd);
            if (branch === "terminal-reference") {
              const terminals = yield* TerminalManager.TerminalManager;
              yield* terminals.open({
                threadId: chat.threadId,
                terminalId: DEFAULT_TERMINAL_ID,
                cwd,
                worktreePath: cwd,
              });
            }
            if (branch.endsWith("-pr")) {
              const ref = {
                host: "github.com",
                repository: "example/fixture",
                number: 7,
                threadId: chat.threadId,
              };
              yield* orchestrator.dispatch({
                type: "thread.pull-request.link",
                commandId: CommandId.make(`link-fixture:${branch}`),
                ...ref,
                url: "https://github.com/example/fixture/pull/7",
                source: "manual",
              });
              if (branch !== "linked-pr")
                yield* orchestrator.dispatch({
                  type: "thread.pull-request-link.sync",
                  commandId: CommandId.make(`sync-fixture:${branch}`),
                  ...ref,
                  snapshot: {
                    state: branch === "open-pr" ? "open" : "closed",
                    title: branch,
                    headBranch: branch,
                    baseBranch: "main",
                    isDraft: false,
                    updatedAt: null,
                    syncedAt: bot.createdAt,
                  },
                  stack: null,
                });
            }
            if (branch === "shared") {
              const { threadId } = yield* launchOrdinaryThread("shares-bot-worktree");
              yield* orchestrator.dispatch({
                type: "thread.metadata.update",
                commandId: CommandId.make("bind-shared-worktree"),
                threadId,
                worktreePath: path.join(cwd, "nested"),
                branch,
              });
              yield* orchestrator.dispatch({
                type: "thread.archive",
                commandId: CommandId.make("archive-shared-worktree"),
                threadId,
              });
            }
            if (branch === "quarantine-race") {
              const { threadId } = yield* launchOrdinaryThread("late-session-reference");
              onQuarantine = (held) =>
                Effect.gen(function* () {
                  expect(yield* fs.exists(cwd)).toBe(false);
                  yield* fs.writeFileString(path.join(held, "local-secret"), "keep me");
                  yield* run(repo, "update-ref", "-d", `refs/remotes/origin/${branch}`);
                  const occurredAt = yield* DateTime.now;
                  const driver = ProviderDriverKind.make("codex");
                  yield* sink.write({
                    events: [
                      {
                        type: "provider-session.attached",
                        id: EventId.make("late-session-reference"),
                        threadId,
                        driver,
                        providerInstanceId: models[0].providerInstanceId,
                        occurredAt,
                        payload: {
                          id: ProviderSessionId.make("late-session-reference"),
                          driver,
                          providerInstanceId: models[0].providerInstanceId,
                          status: "ready",
                          cwd,
                          model: models[0].model,
                          capabilities: CodexProviderCapabilities,
                          createdAt: occurredAt,
                          updatedAt: occurredAt,
                          lastError: null,
                        },
                      },
                    ],
                  });
                }).pipe(Effect.orDie);
            }
            return { branch, cwd, chat };
          }),
        );
        const ordinary = path.join(worktreeRoot, "not-registered");
        yield* run(repo, "worktree", "add", "--detach", ordinary);
        const sentinel = path.join(root, "git-helper-ran");
        const helper = `touch '${sentinel}'; cat`;
        yield* run(repo, "config", "filter.fixture.clean", helper);
        yield* run(repo, "config", "core.sshCommand", `touch '${sentinel}'`);
        const reasons = new Map<string, readonly string[]>([
          ["dirty", ["dirty"]],
          ["ahead", ["unpushed_commits", "unmerged_or_unverified"]],
          ["no-upstream", ["upstream_unverified"]],
          ["unmerged", ["unmerged_or_unverified"]],
          ["linked-pr", ["pull_request_unverified"]],
          ["open-pr", ["open_pull_request"]],
          ["closed-pr", ["unmerged_pull_request"]],
          ["shared", ["dirty", "shared_reference"]],
          ...(scope === "job" ? [["terminal-reference", ["shared_reference"]] as const] : []),
          ["quarantine-race", ["shared_reference", "upstream_unverified", "dirty"]],
          ["locked", ["locked"]],
          ["nested-home", ["outside_managed_root"]],
        ]);
        if (scope === "job") {
          const jobCases = new Set([
            "clean",
            "terminal-reference",
            "dirty",
            "ahead",
            "unmerged",
            "shared",
            "quarantine-race",
          ]);
          yield* EffectWorker.runDaemonWithOptions().pipe(Effect.forkScoped);
          for (const { branch, cwd, chat } of rows.filter(({ branch }) => jobCases.has(branch))) {
            const input = { botId: bot.id, chatId: chat.id };
            const preview = yield* bots.previewDeleteChat(input);
            expect(preview.worktrees).toMatchObject([
              {
                path: cwd,
                disposition:
                  branch === "clean" || branch === "quarantine-race"
                    ? "reclaimable"
                    : expect.stringMatching(/^(preserve|unverified)$/),
              },
            ]);
            const terminals = yield* TerminalManager.TerminalManager;
            if (branch === "terminal-reference") {
              expect(preview.worktrees).toMatchObject([
                { path: cwd, disposition: "preserve", reasons: ["shared_reference"] },
              ]);
              expect(yield* terminals.listMetadata).toContainEqual(
                expect.objectContaining({ threadId: chat.threadId, worktreePath: cwd }),
              );
            }
            const report = yield* bots.deleteChat({
              ...input,
              impactVersion: preview.impactVersion,
              clientRequestId: BotClientRequestId.make(`delete-checkout-${branch}`),
            });
            expect(report).toMatchObject({
              status: "completed",
              preservedWorktrees:
                branch === "clean" ? [] : [{ path: cwd, reasons: reasons.get(branch) }],
            });
            expect(yield* fs.exists(cwd), branch).toBe(branch !== "clean");
            if (branch === "terminal-reference") {
              expect(yield* terminals.listMetadata).not.toContainEqual(
                expect.objectContaining({ threadId: chat.threadId }),
              );
              expect((yield* git.listWorktreeRegistrations(repo))?.entries).toContainEqual(
                expect.objectContaining({ path: cwd }),
              );
            }
          }
          expect(yield* fs.exists(sentinel)).toBe(false);
          expect(yield* fs.exists(ordinary)).toBe(true);
          expect(yield* fs.exists(path.join(home, "SOUL.md"))).toBe(true);
          expect(yield* fs.readFileString(path.join(repo, "README.md"))).toBe(
            "Initial Git fixture\n",
          );
          expect((yield* bots.get({ botId: bot.id })).chats.map(({ id }) => id)).toEqual(
            expect.arrayContaining(
              rows.filter(({ branch }) => !jobCases.has(branch)).map(({ chat }) => chat.id),
            ),
          );
          return;
        }
        const { report } = yield* bots.remove({ botId: bot.id, confirmName: bot.name });
        expect(yield* fs.exists(sentinel)).toBe(false);
        expect(report).toMatchObject({ status: "completed", lastError: null });
        expect(
          new Map(report.preservedWorktrees.map(({ branch, reasons }) => [branch, reasons])),
        ).toEqual(reasons);
        expect(report.preservedWorktrees.find(({ branch }) => branch === "linked-pr")?.prUrl).toBe(
          "https://github.com/example/fixture/pull/7",
        );
        const registrations = yield* git.listWorktreeRegistrations(repo);
        for (const { branch, cwd } of rows) {
          expect(yield* fs.exists(cwd), branch).toBe(branch !== "clean");
          expect(
            registrations?.entries.some(({ path }) => path === cwd),
            branch,
          ).toBe(branch !== "clean");
        }
        expect(yield* fs.exists(ordinary)).toBe(true);
        expect(
          yield* fs.readFileString(path.join(worktreeRoot, "quarantine-race", "local-secret")),
        ).toBe("keep me");
        expect(yield* fs.readFileString(path.join(repo, "README.md"))).toBe(
          "Initial Git fixture\n",
        );
        expect(
          yield* sql`SELECT worktree_path AS path FROM y3_bot_owned_worktrees WHERE bot_id = ${bot.id}`,
        ).toHaveLength(cases.length - 1);
        expect(yield* fs.exists(path.join(home, "SOUL.md"))).toBe(false);
        expect(yield* fs.exists(path.join(home, "workspace", "nested-home", "README.md"))).toBe(
          true,
        );
        expect((yield* run(repo, "ls-remote", "origin", "refs/heads/clean")).stdout).toContain(
          "refs/heads/clean",
        );
        const { bot: sshBot } = yield* bots.create({
          ...botInput(yield* identity.getEnvironmentId, "SSH verification fixture"),
          authorizedProjectIds: [project.id],
        });
        const sshCheckout = path.join(worktreeRoot, "ssh-verification");
        yield* run(repo, "worktree", "add", sshCheckout, "clean");
        yield* bindCheckout(sshBot, "clean", sshCheckout);
        yield* run(
          repo,
          "remote",
          "set-url",
          "origin",
          "ssh://git@unsupported.invalid/example/fixture.git",
        );
        const sshResult = yield* bots.remove({ botId: sshBot.id, confirmName: sshBot.name });
        expect(sshResult.report).toMatchObject({
          status: "completed",
          preservedWorktrees: [{ path: sshCheckout, reasons: ["pull_request_unverified"] }],
        });
        expect(yield* fs.exists(sshCheckout)).toBe(true);
        expect(yield* fs.exists(sentinel)).toBe(false);
      }).pipe(Effect.provide(runtime.layer), Effect.scoped);
    }).pipe(Effect.provide(node)),
);

it.live.each(["bot", "job"] as const)("honors Worker checkout safety when deleting a %s", (scope) =>
  Effect.gen(function* () {
    const rawConfig = yield* makeConfig;
    const hostFs = yield* FileSystem.FileSystem;
    yield* hostFs.makeDirectory(rawConfig.worktreesDir, { recursive: true });
    const config = { ...rawConfig, worktreesDir: yield* hostFs.realPath(rawConfig.worktreesDir) };
    const turns: McpToolkitSupport.ScriptedStartedTurn[] = [];
    const adapter = scripted(0, config.baseDir, turns, ({ providerTurnId }) =>
      Effect.gen(function* () {
        const { turn, events } = turns.find(
          ({ turn }) => `provider-turn:${turn.attemptId}` === providerTurnId,
        )!;
        yield* Queue.offer(events, {
          type: "turn.terminal",
          driver: turn.providerThread.driver,
          providerThreadId: turn.providerThread.id,
          providerTurnId,
          runOrdinal: turn.runOrdinal,
          status: "interrupted",
          failure: null,
          threadDisposition: "reusable",
        });
      }),
    );
    const closed = new Set<ProviderSessionId>();
    const runtime = harness(config, {
      active: true,
      adapters: [
        {
          ...adapter,
          openSession: (input) =>
            adapter.openSession(input).pipe(
              Effect.tap(() =>
                Effect.addFinalizer(() =>
                  Effect.sync(() => {
                    closed.add(input.providerSessionId);
                  }),
                ),
              ),
              Effect.map((session) => ({
                ...session,
                steerTurn: () => Effect.void,
                providerSession: {
                  ...session.providerSession,
                  cwd: input.runtimePolicy.cwd ?? config.baseDir,
                },
              })),
            ),
        },
      ],
    });
    yield* Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const sql = yield* SqlClient.SqlClient;
      const git = yield* GitVcsDriver.GitVcsDriver;
      const bots = yield* getBots;
      const identity = yield* ServerEnvironment.ServerEnvironmentIdentity;
      const threads = yield* ThreadManagementService.ThreadManagementService;
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const tracker = yield* WorktreeSetupTracker.WorktreeSetupTracker;
      const effects = yield* EffectWorker.OrchestrationEffectWorkerV2;
      const client = yield* RpcTest.makeClient(Y3BotsRpcGroup);
      const sink = yield* EventSink.EventSinkV2;
      const project = yield* initGitProject("worker-delete");
      const repo = yield* fs.realPath(project.workspaceRoot);
      const remote = path.join(config.baseDir, "worker-remote.git");
      const run = (cwd: string, ...args: string[]) =>
        git.execute({ operation: "test.workerDeletion", cwd, args });
      yield* run(repo, "init", "--bare", "-b", "main", remote);
      yield* run(repo, "remote", "add", "origin", remote);
      yield* run(repo, "push", "-u", "origin", "main");
      yield* run(repo, "symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main");
      const { bot } = yield* bots.create({
        ...botInput(yield* identity.getEnvironmentId),
        permissionCeiling: "approval-required",
        authorizedProjectIds: [project.id],
      });
      const parent = yield* bots.createChat({
        botId: bot.id,
        title: "Parent",
        projectId: project.id,
      });
      yield* threads.dispatch(nativeMessage(parent.threadId, "worker-delete-parent"));
      yield* effects.drain();
      const children = yield* Effect.forEach(["clean", "dirty"] as const, (kind) =>
        Effect.gen(function* () {
          const worker = yield* client[rpc.delegateWorker]({
            botId: bot.id,
            chatId: parent.id,
            title: kind,
            prompt: "Inspect the checkout",
            clientRequestId: BotClientRequestId.make(`delete-worker-${kind}`),
            modelSelection: models[0],
          });
          const threadId = worker.workerThreadId!;
          yield* tracker.awaitWorkspaceRelease(threadId);
          yield* effects.drain();
          const started = turns.find(({ turn }) => turn.threadId === threadId)!;
          const shell = (yield* orchestrator.getThreadShell(threadId))!;
          const [session] = (yield* orchestrator.getThreadRecords(threadId, ["providerSessions"]))
            .providerSessions;
          expect(session).toMatchObject({ status: "ready", cwd: shell.worktreePath });
          // A release from an older server could leave a ready row after its last detach.
          const staleSessionId = ProviderSessionId.make(`stale-worker:${kind}`);
          yield* sink.write({
            events: [
              {
                type: "provider-session.updated",
                id: EventId.make(`stale-worker-session:${kind}`),
                threadId,
                driver: session!.driver,
                providerInstanceId: session!.providerInstanceId,
                occurredAt: yield* DateTime.now,
                payload: { ...session!, id: staleSessionId },
              },
            ],
          });
          yield* run(shell.worktreePath!, "push", "-u", "origin", shell.branch!);
          if (kind === "dirty")
            yield* fs.writeFileString(
              path.join(shell.worktreePath!, "README.md"),
              "keep this change",
            );
          if (scope === "job" && kind === "dirty") {
            yield* expectCode(
              bots.coordinatorListJobs({
                threadId,
                providerInstanceId: models[0].providerInstanceId,
                providerSessionId: session!.id,
              }),
              "forbidden",
            );
          } else {
            yield* finishTurn(started, "Worker completed");
            yield* waitFor(
              threadId,
              0,
              (event) => event.type === "run.updated" && event.payload.status === "completed",
            );
            yield* effects.drain();
            // The checkpoint can drain before the run-end reaction enqueues the completion steer.
            yield* waitFor(
              parent.threadId,
              0,
              (event) =>
                event.type === "message.updated" &&
                event.payload.delegatedCompletion?.taskIds.some((id) => id === worker.taskId) ===
                  true,
            );
            yield* effects.drain();
            yield* waitFor(
              parent.threadId,
              0,
              (event) =>
                event.type === "subagent.updated" &&
                event.payload.id === worker.taskId &&
                event.payload.completionDelivery?.state === "delivered",
            );
          }
          return { threadId, path: shell.worktreePath!, sessionId: session!.id };
        }),
      );
      const parentTurn = turns.find(({ turn }) => turn.threadId === parent.threadId)!;
      const input = { botId: bot.id, chatId: parent.id };
      let report;
      if (scope === "job") {
        yield* EffectWorker.runDaemonWithOptions().pipe(Effect.forkScoped);
        expect(yield* bots.archiveChat(input)).toMatchObject({ status: "archived" });
        for (const { threadId, path } of children) {
          expect((yield* orchestrator.getThreadShell(threadId))?.activeRunId).toBeNull();
          expect(yield* fs.exists(path)).toBe(true);
        }
        const activeStatuses = new Set(["queued", "running", "needs_you"]);
        const workerStatuses = bots
          .get({ botId: bot.id })
          .pipe(Effect.map(({ workers }) => workers.map(({ status }) => status)));
        expect((yield* workerStatuses).some((status) => activeStatuses.has(status))).toBe(false);
        yield* bots.restoreChat(input);
        expect((yield* workerStatuses).some((status) => activeStatuses.has(status))).toBe(false);
        const preview = yield* bots.previewDeleteChat(input);
        const [clean, dirty] = children.map((child) => child.path);
        expect(preview.worktrees).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              path: clean,
              disposition: "preserve",
              reasons: ["shared_reference"],
            }),
            expect.objectContaining({
              path: dirty,
              disposition: "preserve",
              reasons: ["dirty", "shared_reference"],
            }),
          ]),
        );
        report = yield* bots.deleteChat({
          ...input,
          impactVersion: preview.impactVersion,
          clientRequestId: BotClientRequestId.make("delete-job-workers"),
        });
        expect(report.preservedWorktrees).toEqual(
          preview.worktrees.map(({ disposition: _disposition, ...worktree }) => worktree),
        );
      } else {
        yield* finishTurn(parentTurn, "Parent completed");
        yield* waitFor(
          parent.threadId,
          0,
          (event) => event.type === "run.updated" && event.payload.status === "completed",
        );
        yield* effects.drain();
        report = (yield* bots.remove({ botId: bot.id, confirmName: bot.name })).report;
      }
      for (const { sessionId } of children) {
        expect(closed.has(sessionId)).toBe(true);
        const [session] = yield* sql<{ status: string }>`SELECT status
            FROM orchestration_v2_projection_provider_sessions WHERE provider_session_id = ${sessionId}`;
        expect(session?.status ?? "stopped").toBe("stopped");
      }
      const [clean, dirty] = children.map((child) => child.path);
      expect(report.status).toBe("completed");
      if (scope === "bot")
        expect(report.preservedWorktrees).toMatchObject([{ path: dirty, reasons: ["dirty"] }]);
      expect(yield* fs.exists(clean!)).toBe(scope === "job");
      expect(yield* fs.readFileString(path.join(dirty!, "README.md"))).toBe("keep this change");
      const registrations = yield* git.listWorktreeRegistrations(repo);
      expect(registrations?.entries.some(({ path }) => path === clean)).toBe(scope === "job");
      expect(registrations?.entries.map(({ path }) => path)).toContain(dirty);
      expect(
        yield* sql`SELECT worktree_path AS path FROM y3_bot_owned_worktrees WHERE bot_id = ${bot.id}`,
      ).toEqual(scope === "job" ? [] : [{ path: dirty }]);
    }).pipe(Effect.provide(runtime.layer), Effect.scoped);
  }).pipe(Effect.provide(node)),
);

it.effect.each(["home", "ancestor"] as const)(
  "fails closed on a replaced %s and resumes deletion on startup",
  (swap) =>
    Effect.gen(function* () {
      const config = yield* makeConfig;
      const { bot, home, jobId, quarantine } = yield* Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const sql = yield* SqlClient.SqlClient;
        const bots = yield* getBots;
        const bridge = yield* BotBridge.BotExecutionBridge;
        const identity = yield* ServerEnvironment.ServerEnvironmentIdentity;
        const { bot, chats } = yield* bots.create(botInput(yield* identity.getEnvironmentId));
        const home = path.join(config.baseDir, "bots", bot.id);
        const external = path.join(config.baseDir, "untouchable");
        const sensitive = swap === "home" ? external : path.join(external, bot.id);
        yield* fs.makeDirectory(sensitive, { recursive: true });
        yield* fs.writeFileString(path.join(sensitive, "SOUL.md"), "external");
        const { jobId } = yield* BotDeletionReclaimer.make.pipe(
          Effect.flatMap((reclaimer) => reclaimer.start(bot)),
          Effect.provide(Layer.provideMerge(BotMemory.layer, BotStore.layer)),
        );
        const swapped = swap === "home" ? home : path.dirname(home);
        const parked = path.join(config.baseDir, "original-home");
        yield* fs.rename(swapped, parked);
        yield* fs.symlink(external, swapped);
        const { report } = yield* bots.remove({ botId: bot.id, confirmName: bot.name });
        expect(report).toMatchObject({
          status: "failed",
          completedSteps: [
            "fenced",
            "execution_detached",
            "worktrees_inspected",
            "avatar_rows_reclaimed",
          ],
          lastError: expect.stringContaining("Unsafe Bot deletion path"),
        });
        expect(yield* fs.readFileString(path.join(sensitive, "SOUL.md"))).toBe("external");
        yield* expectCode(
          bridge.beforeDispatch(nativeMessage(chats[0]!.threadId, "after-fence")),
          "deleted",
        );
        yield* fs.remove(swapped);
        yield* fs.rename(parked, swapped);
        const quarantine = path.join(config.baseDir, ".bot-deletion-quarantine", jobId);
        if (swap === "home" && !(yield* HostProcess.isWindows)) {
          // Simulate a restart after the atomic rename, including a replacement attempt in quarantine.
          yield* fs.makeDirectory(quarantine, { recursive: true, mode: 0o700 });
          const held = path.join(quarantine, "home");
          yield* fs.symlink(sensitive, held);
          yield* fs.rename(home, parked);
          const replaced = yield* bots.remove({ botId: bot.id, confirmName: bot.name });
          expect(replaced.report).toMatchObject({
            status: "failed",
            lastError: expect.stringContaining("Unsafe Bot deletion path"),
          });
          expect(yield* fs.readFileString(path.join(sensitive, "SOUL.md"))).toBe("external");
          yield* fs.remove(held);
          yield* fs.rename(parked, held);
        }
        yield* sql`UPDATE y3_bot_deletion_jobs SET status = 'running' WHERE job_id = ${jobId}`;
        return { bot, home, jobId, quarantine };
      }).pipe(Effect.provide(harness(config).layer), Effect.scoped);
      yield* Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const bots = yield* getBots;
        yield* bots.subscribeIndex.pipe(
          Stream.filter(
            (event) => event.deletedBackingProjectIds?.includes(bot.backingProjectId!) === true,
          ),
          Stream.runHead,
        );
        const report = yield* bots.getDeletionReport({ jobId });
        expect(report).toMatchObject({ jobId, status: "completed", lastError: null });
        expect(yield* fs.exists(home)).toBe(false);
        expect(yield* fs.exists(quarantine)).toBe(false);
        expect((yield* bots.remove({ botId: bot.id, confirmName: bot.name })).report).toEqual(
          report,
        );
      }).pipe(Effect.provide(harness(config, { active: true }).layer), Effect.scoped);
    }).pipe(Effect.provide(node)),
);

it.effect("publishes a deletion delta for an already archived Bot", () =>
  Effect.gen(function* () {
    const config = yield* makeConfig;
    yield* Effect.gen(function* () {
      const bots = yield* getBots;
      const identity = yield* ServerEnvironment.ServerEnvironmentIdentity;
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const { threadId } = yield* launchOrdinaryThread("ordinary-alongside-archived-bot");
      const ordinaryBefore = yield* orchestrator.getThreadShell(threadId);
      expect(ordinaryBefore).not.toBeNull();
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const sql = yield* SqlClient.SqlClient;
      const host = yield* identity.getEnvironmentId;
      const { bot, chats } = yield* bots.create({
        ...botInput(host),
        clientRequestId: BotClientRequestId.make("delete-archive-fixture"),
      });
      const { bot: another } = yield* bots.create(botInput(host, "Unaffected"));
      const project = yield* initGitProject("external-delete-fixture");
      yield* bots.authorizeProject({ botId: bot.id, projectId: project.id, confirmed: true });
      yield* bots.upsertAutomation(scheduled(bot.id));
      const privateHome = path.join(config.baseDir, "bots", bot.id);
      const workspace = path.join(privateHome, "workspace");
      const external = path.join(project.workspaceRoot, "global-skill");
      yield* fs.makeDirectory(external);
      yield* fs.writeFileString(path.join(external, "SKILL.md"), "keep this skill");
      yield* fs.makeDirectory(path.join(workspace, "private-skill"), { recursive: true });
      yield* fs.writeFileString(path.join(workspace, "private-skill", "SKILL.md"), "owned");
      yield* fs.symlink(external, path.join(workspace, "external-link"));
      const image = { source: "builtin_local", prompt: "Compass rose" } as const;
      const proposal = yield* bots.generateAvatarCandidates(
        { ...image, botId: bot.id },
        avatarSession,
      );
      const { assetId: exclusive } = yield* bots.uploadAvatarImage({
        botId: bot.id,
        mimeType: "image/png",
        base64: renderLocalAvatar(image, 0).bytes.toString("base64"),
      });
      const { assetId: shared } = yield* bots.uploadAvatarImage({
        botId: bot.id,
        mimeType: "image/png",
        base64: renderLocalAvatar(image, 1).bytes.toString("base64"),
      });
      const role = yield* bots.upsertRolePreset({
        name: "Keep avatar",
        description: "",
        avatar: { kind: "emoji", value: "🧭" },
      });
      yield* sql`UPDATE y3_bot_role_presets SET record = json_set(record, '$.avatar', json_object('kind', 'image', 'assetId', ${shared})) WHERE id = ${role.id}`;
      yield* sql`INSERT INTO y3_bot_skill_authorizations (bot_id, pins) VALUES (${bot.id}, '[]') ON CONFLICT DO NOTHING`;
      const homeFiles = ["SOUL.md", "MEMORY.md", "workspace/private-skill/SKILL.md"].map((file) =>
        path.join(privateHome, file),
      );
      yield* bots.archive({ botId: bot.id });
      for (const file of homeFiles) expect(yield* fs.exists(file)).toBe(true);
      expect(yield* fs.readFileString(homeFiles[0]!)).toBe("Atlas instructions");
      expect((yield* bots.get({ botId: bot.id })).automations[0]?.nextRunAt).toBeNull();
      const clients = yield* Effect.forEach(["local", "peer"], () =>
        Effect.gen(function* () {
          const events = yield* Queue.unbounded<Stream.Success<typeof bots.subscribeIndex>>();
          yield* bots.subscribeIndex.pipe(
            Stream.runForEach((event) => Queue.offer(events, event)),
            Effect.forkScoped,
          );
          const snapshot = yield* Queue.take(events);
          expect(snapshot).toMatchObject({ type: "snapshot", bots: [{ id: another.id }] });
          return { events, revision: snapshot.revision };
        }),
      );
      const before = yield* bots.list();
      expect(before.bots).toEqual(
        expect.arrayContaining([expect.objectContaining({ id: bot.id, status: "archived" })]),
      );

      const { report } = yield* bots.remove({ botId: bot.id, confirmName: bot.name });
      expect(report).toMatchObject({ status: "completed", lastError: null });

      for (const { events, revision } of clients) {
        expect(yield* Queue.take(events)).toEqual({
          type: "delta",
          fromRevision: revision,
          revision: revision + 1,
          upserted: [],
          removed: [bot.id],
          deletedBackingProjectIds: [bot.backingProjectId],
        });
      }
      const after = {
        revision: before.revision + 1,
        bots: before.bots.filter(({ id }) => id === another.id),
        deletedBackingProjectIds: [bot.backingProjectId],
      };
      expect(yield* bots.list()).toEqual(after);
      expect(Option.getOrThrow(yield* Stream.runHead(bots.subscribeIndex))).toEqual({
        type: "snapshot",
        ...after,
      });
      yield* expectCode(bots.restore({ botId: bot.id }), "not_found");
      expect(yield* orchestrator.getThreadShell(threadId)).toEqual(ordinaryBefore);
      expect(yield* orchestrator.getThreadShell(chats[0]!.threadId)).toBeNull();
      expect(yield* fs.exists(privateHome)).toBe(false);
      expect(yield* fs.exists(path.join(config.baseDir, "bots", another.id))).toBe(true);
      expect(yield* fs.readFileString(path.join(external, "SKILL.md"))).toBe("keep this skill");
      const assets = path.join(config.baseDir, "bots", "_assets");
      for (const asset of [exclusive, ...proposal.candidates.map(({ assetId }) => assetId)])
        expect(yield* fs.exists(path.join(assets, `${asset}.png`))).toBe(false);
      expect(yield* fs.exists(path.join(assets, `${shared}.png`))).toBe(true);
      for (const table of [
        "y3_bot_chats",
        "y3_bot_workers",
        "y3_bot_automations",
        "y3_bot_runs",
        "y3_bot_skill_authorizations",
        "y3_bot_project_authorizations",
        "y3_bot_avatar_assets",
        "y3_bot_avatar_proposals",
        "y3_bot_memory_revisions",
      ]) {
        expect(yield* sql`SELECT * FROM ${sql(table)} WHERE bot_id = ${bot.id}`, table).toEqual([]);
      }
      expect(yield* sql`SELECT * FROM y3_bot_bots WHERE id = ${bot.id}`).toEqual([]);
      expect(yield* sql`SELECT bot_id FROM y3_deleted_bots WHERE bot_id = ${bot.id}`).toEqual([
        { bot_id: bot.id },
      ]);
      expect(
        yield* sql`SELECT threadId FROM y3_bot_deleted_threads WHERE botId = ${bot.id}`,
      ).toEqual([{ threadId: chats[0]!.threadId }]);
      expect(
        yield* bots.getCreateReceipt({
          clientRequestId: BotClientRequestId.make("delete-archive-fixture"),
        }),
      ).toEqual({ status: "deleted", botId: bot.id });
      expect(yield* bots.getDeletionReport({ jobId: report.jobId })).toEqual(report);
    }).pipe(Effect.provide(harness(config).layer), Effect.scoped);
  }).pipe(Effect.provide(node)),
);

it.live("syncs Home and idle Job models over two WebSockets", () =>
  Effect.gen(function* () {
    const config = yield* makeConfig;
    const captured = yield* Ref.make<readonly CapturingCodex.CapturedTurn[]>([]);
    const adapter = CapturingCodex.makeCapturingCodexAdapter(captured, {
      modelSelection: BotBridge.toModelSelection(models[0]),
      response: "Bot reply",
    });
    const codexSelections: ProviderAdapter.ProviderAdapterTurnInput["modelSelection"][] = [];
    const claudeTurns: McpToolkitSupport.ScriptedStartedTurn[] = [];
    const runtime = harness(config, {
      active: true,
      adapters: [
        {
          ...adapter,
          botCapabilities: verifiedBotCapabilities,
          openSession: (input) =>
            adapter.openSession(input).pipe(
              Effect.map((session) => ({
                ...session,
                startTurn: (turn) =>
                  session
                    .startTurn(turn)
                    .pipe(
                      Effect.tap(() =>
                        Effect.sync(() => codexSelections.push(turn.modelSelection)),
                      ),
                    ),
              })),
            ),
        },
        scripted(1, config.baseDir, claudeTurns),
      ],
    });
    yield* Effect.gen(function* () {
      const identity = yield* ServerEnvironment.ServerEnvironmentIdentity;
      const threads = yield* ThreadManagementService.ThreadManagementService;
      const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
      const { threadId: ordinary } = yield* launchOrdinaryThread("ordinary-before-bot");
      const ordinaryProject = ProjectId.make("ordinary-before-bot");
      const { subscribeShell, dispatchCommand } = ORCHESTRATION_V2_WS_METHODS;
      const shellGroup = RpcGroup.make(WsOrchestrationV2SubscribeShellRpc);
      const group = shellGroup.merge(OrchestrationDispatchWsRpcGroup, Y3BotsRpcGroup);
      const routes = RpcServer.layerHttp({ group, path: "/ws" }).pipe(
        Layer.provide(RpcSerialization.layerJson),
        Layer.provide(RpcAuthorization.layer([AuthOrchestrationOperateScope])),
        Layer.provide(
          RpcInstrumentation.makeRpcInstrumentationLayer({
            userAgent: undefined,
            surface: "web",
          }),
        ),
        Layer.provide(
          shellGroup.toLayer({
            [subscribeShell]: (input) => Stream.unwrap(subscribeOrchestrationV2Shell(input)),
          }),
        ),
        Layer.provide(
          OrchestrationDispatchWsRpcGroup.toLayer({
            [dispatchCommand]: (command) =>
              threads
                .dispatch(
                  ThreadManagementService.withCreationProvenance(command, {
                    createdBy: "user",
                    creationSource: "web",
                  }),
                )
                .pipe(
                  Effect.orDie,
                  Effect.map(({ sequence }) => ({ sequence })),
                ),
          }),
        ),
      );
      const context = yield* Layer.build(
        HttpRouter.serve(routes, { disableListenLog: true }).pipe(
          Layer.provideMerge(
            NodeHttpServer.layer(NodeHttp.createServer, { host: "127.0.0.1", port: 0 }),
          ),
        ),
      );
      const origin = HttpServer.formatAddress(Context.get(context, HttpServer.HttpServer).address);
      const connect = Effect.fnUntraced(function* () {
        const protocol = yield* Layer.build(
          RpcClient.layerProtocolSocket().pipe(
            Layer.provide(NodeSocket.layerWebSocket(`${origin.replace(/^http/, "ws")}/ws`)),
            Layer.provide(RpcSerialization.layerJson),
          ),
        );
        return yield* RpcClient.make(group).pipe(Effect.provideContext(protocol));
      });
      const shellInput = { requestCompletionMarker: true, acceptShellDeltas: true };
      const clients = yield* Effect.forEach(["creator", "peer"] as const, () =>
        Effect.gen(function* () {
          const client = yield* connect();
          const shell = yield* Queue.unbounded<OrchestrationV2ShellStreamItem>();
          const index = yield* Queue.unbounded<BotIndexEvent>();
          yield* client[subscribeShell](shellInput).pipe(
            Stream.runForEach((item) => Queue.offer(shell, item)),
            Effect.forkScoped,
          );
          yield* client[rpc.subscribeIndex]({}).pipe(
            Stream.runForEach((item) => Queue.offer(index, item)),
            Effect.forkScoped,
          );
          expect(yield* Queue.take(shell)).toMatchObject({
            kind: "snapshot",
            snapshot: { projects: [{ id: ordinaryProject }], threads: [{ id: ordinary }] },
          });
          expect(yield* Queue.take(shell)).toMatchObject({ kind: "synchronized" });
          expect(yield* Queue.take(index)).toMatchObject({ type: "snapshot", bots: [] });
          return { client, shell, index };
        }),
      );
      const [{ client: creator }] = clients;
      const detail = yield* creator[rpc.create](botInput(yield* identity.getEnvironmentId));
      const projectId = detail.bot.backingProjectId!;
      const home = detail.chats[0]!;
      expect(isBotBackingProjectId(projectId)).toBe(true);
      expect(home.projectId).toBe(projectId);
      expect(detail.items).toHaveLength(0);

      for (const { client, shell, index } of clients) {
        const project = yield* Queue.take(shell);
        const thread = yield* Queue.take(shell);
        expect(project).toMatchObject({ kind: "project.updated", project: { id: projectId } });
        expect(thread).toMatchObject({
          kind: "thread.updated",
          thread: { id: home.threadId, projectId },
        });
        expect(
          "sequence" in project && "sequence" in thread && project.sequence < thread.sequence,
        ).toBe(true);
        if (client === creator) {
          expect(
            yield* client[dispatchCommand](
              nativeMessage(home.threadId, "first-bot-turn", "Bot first turn"),
            ),
          ).toMatchObject({ sequence: expect.any(Number) });
        }
        expect(yield* Queue.take(index)).toMatchObject({
          type: "delta",
          upserted: [{ id: detail.bot.id }],
        });
      }
      const coldClient = yield* connect();
      const cold = Option.getOrThrow(yield* Stream.runHead(coldClient[subscribeShell](shellInput)));
      expect(cold).toMatchObject({
        kind: "snapshot",
        snapshot: {
          projects: expect.arrayContaining([
            expect.objectContaining({ id: projectId }),
            expect.objectContaining({ id: ordinaryProject }),
          ]),
          threads: expect.arrayContaining([
            expect.objectContaining({ id: home.threadId, projectId }),
            expect.objectContaining({ id: ordinary, projectId: ordinaryProject }),
          ]),
        },
      });
      yield* worker.drain();
      yield* waitFor(
        home.threadId,
        0,
        (event) => event.type === "run.updated" && event.payload.completedAt !== null,
      );
      yield* worker.drain();
      expect(yield* Ref.get(captured)).toHaveLength(1);
      const botId = detail.bot.id;
      const job = yield* creator[rpc.createChat]({ botId, title: "Frozen Job" });
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      yield* creator[dispatchCommand](nativeMessage(job.threadId, "job-before-model-sync"));
      yield* worker.drain();
      yield* waitFor(
        job.threadId,
        0,
        (event) => event.type === "run.updated" && event.payload.status === "completed",
      );
      yield* worker.drain();
      const priorJob = yield* orchestrator.getThreadRecords(job.threadId, [
        "messages",
        "providerSessions",
        "runs",
      ]);
      const priorSession = priorJob.providerSessions[0]!.id;
      const codexWithOptions = {
        ...models[0],
        options: [{ id: "reasoningEffort", value: "high" }],
      };
      for (const [index, model] of [codexWithOptions, models[1]].entries()) {
        const selection = BotBridge.toModelSelection(model);
        expect(
          yield* creator[rpc.update]({
            botId,
            defaultModelSelection: model,
            modelSyncScope: "home_only",
          }),
        ).toMatchObject({
          authVersion: detail.bot.authVersion,
          defaultModelSelection: model,
          modelSync: { home: "applied", jobs: [] },
        });
        for (const { client, shell, index: botIndex } of clients) {
          expect(
            yield* Stream.fromQueue(botIndex).pipe(
              Stream.filter(
                (event) =>
                  event.type === "delta" &&
                  event.upserted.some(
                    (bot) =>
                      bot.id === botId &&
                      modelSelectionsEqual(
                        BotBridge.toModelSelection(bot.defaultModelSelection),
                        selection,
                      ),
                  ),
              ),
              Stream.runHead,
            ),
          ).toMatchObject({ _tag: "Some" });
          expect(
            yield* Stream.fromQueue(shell).pipe(
              Stream.filter(
                (event) =>
                  (event.kind === "thread.updated" &&
                    event.thread.id === home.threadId &&
                    modelSelectionsEqual(event.thread.modelSelection, selection)) ||
                  (event.kind === "thread.patched" &&
                    event.threadId === home.threadId &&
                    event.patch.modelSelection !== undefined &&
                    modelSelectionsEqual(event.patch.modelSelection, selection)),
              ),
              Stream.runHead,
            ),
          ).toMatchObject({ _tag: "Some" });
          const { chats } = yield* client[rpc.get]({ botId });
          expect(chats.find((chat) => chat.id === home.id)?.frozenModelSelection).toEqual(model);
          expect(chats.find((chat) => chat.id === job.id)?.frozenModelSelection).toEqual(models[0]);
        }
        expect((yield* threads.getThreadShell(home.threadId))?.modelSelection).toEqual(selection);
        const { sequence } = yield* clients[1]!.client[dispatchCommand](
          nativeMessage(home.threadId, `after-home-model-${index}`),
        );
        yield* worker.drain();
        if (index === 0) {
          expect(codexSelections.at(-1)).toEqual(selection);
        } else {
          yield* waitFor(
            home.threadId,
            sequence,
            (event) =>
              event.type === "run.updated" &&
              event.payload.userMessageId === `after-home-model-${index}` &&
              event.payload.status !== "queued",
          );
          yield* worker.drain();
          expect(claudeTurns[0]?.turn.modelSelection).toEqual(selection);
          yield* finishTurn(claudeTurns[0]!, "Claude reply");
        }
        yield* waitFor(
          home.threadId,
          sequence,
          (event) =>
            event.type === "run.updated" &&
            event.payload.userMessageId === `after-home-model-${index}` &&
            event.payload.completedAt !== null,
        );
        yield* worker.drain();
      }
      const selection = BotBridge.toModelSelection(models[1]);
      const beforeBulkRevision = (yield* creator[rpc.list]({})).revision;
      expect(
        yield* creator[rpc.update]({
          botId,
          defaultModelSelection: models[1],
          modelSyncScope: "home_and_idle_jobs",
        }),
      ).toMatchObject({
        authVersion: detail.bot.authVersion,
        modelSync: { home: "unchanged", jobs: [{ chatId: job.id, status: "synced" }] },
      });
      for (const { client, shell, index } of clients) {
        expect(
          yield* Stream.fromQueue(index).pipe(
            Stream.filter(
              (event) =>
                event.type === "delta" &&
                event.revision > beforeBulkRevision &&
                event.upserted.some((row) => row.id === botId),
            ),
            Stream.runHead,
          ),
        ).toMatchObject({ _tag: "Some" });
        expect(
          yield* Stream.fromQueue(shell).pipe(
            Stream.filter(
              (event) =>
                (event.kind === "thread.updated" &&
                  event.thread.id === job.threadId &&
                  modelSelectionsEqual(event.thread.modelSelection, selection)) ||
                (event.kind === "thread.patched" &&
                  event.threadId === job.threadId &&
                  event.patch.modelSelection !== undefined &&
                  modelSelectionsEqual(event.patch.modelSelection, selection)),
            ),
            Stream.runHead,
          ),
        ).toMatchObject({ _tag: "Some" });
        const { chats } = yield* client[rpc.get]({ botId });
        expect(chats.find(({ id }) => id === job.id)).toMatchObject({
          id: job.id,
          threadId: job.threadId,
          projectId: job.projectId,
          frozenModelSelection: models[1],
          permissionCeiling: job.permissionCeiling,
        });
      }
      const migratedJob = yield* orchestrator.getThreadRecords(job.threadId, [
        "messages",
        "providerSessions",
        "runs",
      ]);
      expect(migratedJob).toMatchObject({
        thread: { modelSelection: selection, worktreePath: priorJob.thread.worktreePath },
        messages: priorJob.messages,
        runs: priorJob.runs,
        providerSessions: [],
      });
      yield* clients[1]!.client[dispatchCommand](
        nativeMessage(job.threadId, "job-after-model-sync"),
      );
      yield* worker.drain();
      const migratedTurn = claudeTurns.at(-1)!;
      expect(migratedTurn.turn).toMatchObject({
        threadId: job.threadId,
        modelSelection: selection,
      });
      expect(migratedTurn.turn.providerThread.providerSessionId).not.toBe(priorSession);
      expect(migratedTurn.turn.message.text).toContain("job-before-model-sync");
      yield* finishTurn(migratedTurn, "New Job model reply");
      yield* waitFor(
        job.threadId,
        0,
        (event) =>
          event.type === "run.updated" &&
          event.payload.id === migratedTurn.turn.runId &&
          event.payload.status === "completed",
      );
      yield* worker.drain();
      yield* creator[rpc.archive]({ botId });
      const archiveRevisions = yield* Effect.forEach(clients, ({ index }) =>
        Effect.gen(function* () {
          const archived = Option.getOrThrow(
            yield* Stream.fromQueue(index).pipe(
              Stream.filter((event) => event.type === "delta" && event.removed.includes(botId)),
              Stream.runHead,
            ),
          );
          return archived.revision;
        }),
      );
      yield* creator[rpc.delete]({ botId, confirmName: detail.bot.name });
      for (const [i, { index }] of clients.entries()) {
        const deleted = Option.getOrThrow(
          yield* Stream.fromQueue(index).pipe(
            Stream.filter(
              (event) =>
                event.type === "delta" &&
                event.deletedBackingProjectIds?.includes(projectId) === true,
            ),
            Stream.runHead,
          ),
        );
        expect(deleted).toMatchObject({
          type: "delta",
          upserted: [],
          removed: [botId],
          deletedBackingProjectIds: [projectId],
        });
        expect(deleted.revision).toBeGreaterThan(archiveRevisions[i]!);
      }
    }).pipe(Effect.provide(runtime.layer), Effect.scoped);
  }).pipe(Effect.provide(node)),
);

it.effect.each(["job", "assigned"] as const)(
  "migrates %s chats with fresh native bindings, even on the same provider",
  (kind) =>
    Effect.gen(function* () {
      const config = yield* makeConfig;
      const turns: McpToolkitSupport.ScriptedStartedTurn[] = [];
      const opens: ProviderAdapter.ProviderAdapterOpenSessionInput[] = [];
      const resumes: ProviderSessionId[] = [];
      const runtime = harness(config, {
        active: true,
        liveMcpRegistry: true,
        settings: { mcpServers: { notes: fixtureMcpHttp } },
        adapters: ([0, 1] as const).map((i) => {
          const adapter = scripted(i, config.baseDir, turns);
          return {
            ...adapter,
            openSession: (input) =>
              Effect.map(adapter.openSession(input), (session) => {
                opens.push(input);
                return {
                  ...session,
                  ensureThread: (thread) =>
                    Effect.map(session.ensureThread(thread), (native) => ({
                      ...native,
                      nativeThreadRef: {
                        ...native.nativeThreadRef!,
                        nativeId: `native:${input.providerSessionId}`,
                      },
                    })),
                  resumeThread: (request) =>
                    session.resumeThread!(request).pipe(
                      Effect.tap(() => Effect.sync(() => resumes.push(input.providerSessionId))),
                    ),
                };
              }),
          } satisfies ProviderAdapter.ProviderAdapter["Service"];
        }),
      });
      yield* Effect.gen(function* () {
        const bots = yield* getBots;
        const identity = yield* ServerEnvironment.ServerEnvironmentIdentity;
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        const workers = yield* EffectWorker.OrchestrationEffectWorkerV2;
        const sessions = yield* ProviderSessionManager.ProviderSessionManagerV2;
        const sql = yield* SqlClient.SqlClient;
        const { threadId } = yield* launchOrdinaryThread(
          `migrate-${kind}`,
          undefined,
          kind === "assigned",
        );
        if (kind === "assigned") {
          const tracker = yield* WorktreeSetupTracker.WorktreeSetupTracker;
          yield* tracker.awaitWorkspaceRelease(threadId);
        }
        const { thread: original } = yield* orchestrator.getThreadRecords(threadId, []);
        const { projectId } = original;
        if (kind === "assigned") expect(original.worktreePath).not.toBeNull();
        const { bot } = yield* bots.create({
          ...botInput(yield* identity.getEnvironmentId),
          workspaceMode: "project",
          projectId,
          enabledMcpServers: ["notes", "t3-code/t3_thread_read"],
        });
        const botId = bot.id;
        const key = BotClientRequestId.make;
        const getChat = (chatId: BotChatId) =>
          bots
            .get({ botId })
            .pipe(Effect.map(({ chats }) => chats.find(({ id }) => id === chatId)!));
        let chat;
        if (kind === "job") {
          chat = yield* bots.createChat({ botId, title: "Model migration Job" });
        } else {
          const { eligibleBots } = yield* bots.listEligibleBotsForProject({ threadId });
          const assigned = yield* bots.assignThread({
            botId,
            threadId,
            expectedAuthorityEpoch: 0,
            clientRequestId: key("model-test-assign"),
            expectedConfirmationVersion: eligibleBots.find(({ botId: id }) => id === botId)!
              .confirmationVersion,
          });
          chat = yield* getChat(assigned.assignment!.chatId);
        }
        const target = { botId, chatId: chat.id };
        const records = () =>
          orchestrator.getThreadRecords(chat.threadId, [
            "runs",
            "messages",
            "providerSessions",
            "runtimeRequests",
            "contextTransfers",
          ]);
        const send = Effect.fnUntraced(function* (text: string) {
          yield* bots.sendChatMessage({ ...target, clientRequestId: key(text), text });
          yield* workers.drain();
          return turns.at(-1)!;
        });
        const finish = Effect.fnUntraced(function* (
          started: McpToolkitSupport.ScriptedStartedTurn,
        ) {
          yield* finishTurn(started, "Portable reply marker");
          yield* waitFor(
            chat.threadId,
            0,
            (event) =>
              event.type === "run.updated" &&
              event.payload.id === started.turn.runId &&
              event.payload.status === "completed",
          );
          yield* workers.drain();
        });
        const first = yield* send("private conversation marker");
        const firstSession = first.turn.providerThread.providerSessionId!;
        const approval = yield* emitRequest(first, "command", firstSession);
        yield* waitFor(
          chat.threadId,
          0,
          (event) => event.type === "runtime-request.updated" && event.payload.id === approval,
        );
        const pending = (yield* records()).runtimeRequests.find(({ id }) => id === approval)!;
        yield* Queue.offer(first.events, {
          type: "runtime_request.updated",
          driver: first.turn.providerThread.driver,
          runtimeRequest: {
            ...pending,
            status: "resolved",
            decision: "accept",
            resolvedAt: yield* DateTime.now,
          },
        });
        yield* waitFor(
          chat.threadId,
          0,
          (event) =>
            event.type === "runtime-request.updated" &&
            event.payload.id === approval &&
            event.payload.status === "resolved",
        );
        yield* finish(first);
        const before = yield* records();
        expect(before.providerSessions.map(({ id }) => id)).toEqual([firstSession]);
        const registry = yield* McpSessionRegistry.McpSessionRegistry;
        const mcpSessions = yield* McpProviderSessions.McpProviderSessions;
        const gateway = yield* McpGateway.McpGateway;
        const credential = (yield* mcpSessions.read(chat.threadId))!;
        const token = credential.authorizationHeader.slice("Bearer ".length);
        const scope = (yield* registry.resolve(token))!;
        const route = yield* gateway.upstream(scope, "notes");
        expect(route?.isActiveNow?.()).toBe(true);
        const bridge = yield* BotBridge.BotExecutionBridge;
        const services = yield* Effect.context<
          | McpSessionRegistry.McpSessionRegistry
          | ServerSettings.ServerSettingsService
          | ThreadManagementService.ThreadManagementService
        >();
        const routes = McpHttpServer.layerMcpTransport(threadReadTestRegistration).pipe(
          Layer.provide(Layer.succeedContext(services)),
          Layer.provide(Layer.succeed(BotBridge.BotExecutionBridge, bridge)),
        );
        const { handler } = yield* Effect.acquireRelease(
          Effect.sync(() => HttpRouter.toWebHandler(routes, { disableLogger: true })),
          ({ dispose }) => Effect.promise(dispose),
        );
        const call = Effect.promise(() =>
          handler(
            new Request("http://127.0.0.1/mcp", {
              method: "POST",
              headers: {
                authorization: credential.authorizationHeader,
                "content-type": "application/json",
                accept: "application/json, text/event-stream",
                "mcp-method": "tools/call",
                "mcp-name": "t3_thread_read",
                "mcp-protocol-version": "2026-07-28",
              },
              body: JSON.stringify({
                jsonrpc: "2.0",
                id: 1,
                method: "tools/call",
                params: {
                  name: "t3_thread_read",
                  arguments: { threadId: chat.threadId },
                  _meta: {
                    "io.modelcontextprotocol/protocolVersion": "2026-07-28",
                    "io.modelcontextprotocol/clientCapabilities": {},
                    "io.modelcontextprotocol/clientInfo": { name: "mcp-test", version: "1.0.0" },
                  },
                },
              }),
            }),
          ),
        );
        const baseline = yield* call;
        expect(baseline.status).toBe(200);
        expect(yield* Effect.promise(() => baseline.text())).toContain('"forwarded":true');
        const staleMessage = yield* bridge.beforeDispatch(
          nativeMessage(
            chat.threadId,
            "admitted-before-model-migration",
            undefined,
            BotBridge.toModelSelection(models[0]),
            chat.authorityEpoch,
          ),
        );
        const sameProvider = { ...models[0], options: [{ id: "reasoningEffort", value: "high" }] };
        const updatedBot = yield* bots.update({
          botId,
          defaultModelSelection: sameProvider,
          modelSyncScope: kind === "assigned" ? "home_and_idle_jobs" : "home_only",
        });
        expect(updatedBot.modelSync?.jobs).toEqual([]);
        yield* expectCode(
          bots.migrateChatRuntime({ ...target, expectedAuthorityEpoch: 9, useBotDefault: true }),
          "conflict",
        );
        yield* expectCode(
          bots.migrateChatRuntime({
            ...target,
            expectedUpdatedAt: "2020-01-01T00:00:00.000Z",
            useBotDefault: true,
          }),
          "conflict",
        );
        if (kind === "assigned") {
          yield* expectCode(
            bots.migrateChatRuntime({
              ...target,
              permissionCeiling: "approval-required",
              useBotDefault: true,
            }),
            "invalid_transition",
          );
        }
        const guards = {
          expectedAuthorityEpoch: chat.authorityEpoch ?? 0,
          expectedUpdatedAt: chat.updatedAt,
        };
        yield* sql`CREATE TRIGGER fail_write_bot_model BEFORE UPDATE OF frozen_model_selection ON y3_bot_chats
        WHEN NEW.frozen_model_selection != OLD.frozen_model_selection
        BEGIN SELECT RAISE(ABORT, 'model write failed'); END`;
        yield* expectCode(
          bots.migrateChatRuntime({ ...target, ...guards, useBotDefault: true }),
          "internal",
        );
        expect(yield* records()).toEqual(before);
        expect(yield* sessions.isLive(firstSession)).toBe(true);
        expect((yield* call).status).toBe(200);
        expect(route?.isActiveNow?.()).toBe(true);
        expect((yield* getChat(chat.id)).frozenModelSelection).toEqual(models[0]);
        yield* sql`DROP TRIGGER fail_write_bot_model`;
        let migrated;
        {
          const entered = yield* Deferred.make<void>();
          const resume = yield* Deferred.make<void>();
          const acquire = bridge.withToolAuthority;
          using _gate = vi
            .spyOn(bridge, "withToolAuthority")
            .mockImplementation(
              <A, E, R>(
                threadId: ThreadId,
                epoch: number,
                effect: Effect.Effect<A, E, R>,
                isCurrent?: Effect.Effect<boolean>,
              ) =>
                Deferred.succeed(entered, undefined).pipe(
                  Effect.andThen(Deferred.await(resume)),
                  Effect.andThen(acquire(threadId, epoch, effect, isCurrent)),
                ),
            );
          const waiting = yield* call.pipe(Effect.forkScoped);
          expect(yield* Effect.race(Deferred.await(entered), Fiber.join(waiting))).toBeUndefined();
          migrated = yield* bots.migrateChatRuntime({
            ...target,
            ...guards,
            useBotDefault: true,
          });
          yield* Deferred.succeed(resume, undefined);
          const rejected = yield* Fiber.join(waiting);
          expect(yield* Effect.promise(() => rejected.text())).toContain(
            "Bot policy does not allow 't3_thread_read'",
          );
        }
        expect(yield* sessions.isLive(firstSession)).toBe(true);
        expect((yield* call).status).toBe(401);
        expect(yield* registry.resolve(token)).toBeUndefined();
        expect(yield* gateway.upstream(scope, "notes")).toBeUndefined();
        expect(route?.isActiveNow?.()).toBe(false);
        expect((yield* bots.get({ botId })).bot.authVersion).toBe(bot.authVersion);
        expect(migrated).toMatchObject({
          id: chat.id,
          threadId: chat.threadId,
          projectId: chat.projectId,
          workspaceLabel: chat.workspaceLabel,
          permissionCeiling: chat.permissionCeiling,
          frozenModelSelection: sameProvider,
        });
        expect(yield* records()).toMatchObject({
          thread: {
            modelSelection: BotBridge.toModelSelection(sameProvider),
            projectId: before.thread.projectId,
            worktreePath: before.thread.worktreePath,
            runtimeMode: before.thread.runtimeMode,
            interactionMode: before.thread.interactionMode,
            ...(before.thread.authorityEpoch === undefined
              ? {}
              : { authorityEpoch: before.thread.authorityEpoch }),
            activeProviderThreadId: null,
          },
          runs: before.runs,
          messages: before.messages,
          runtimeRequests: before.runtimeRequests,
          providerSessions: [],
        });
        expect(yield* orchestrator.dispatch(staleMessage).pipe(Effect.flip)).toMatchObject({
          cause: { code: "conflict" },
        });
        expect((yield* records()).runs).toEqual(before.runs);
        const second = yield* send("after-same-provider-model");
        const secondSession = second.turn.providerThread.providerSessionId!;
        expect(secondSession).not.toBe(firstSession);
        expect(yield* sessions.isLive(firstSession)).toBe(false);
        expect(second.turn.modelSelection).toEqual(BotBridge.toModelSelection(sameProvider));
        expect(second.turn.message.text).toContain("private conversation marker");
        const freshRequest = yield* emitRequest(second, "command", secondSession);
        yield* waitFor(
          chat.threadId,
          0,
          (event) => event.type === "runtime-request.updated" && event.payload.id === freshRequest,
        );
        expect(
          (yield* records()).runtimeRequests.find(({ id }) => id === freshRequest),
        ).toMatchObject({ status: "pending" });
        yield* finish(second);
        yield* bots.migrateChatRuntime({ ...target, modelSelection: models[1] });
        const third = yield* send("after-cross-provider-model");
        const thirdSession = third.turn.providerThread.providerSessionId!;
        expect(third.turn.modelSelection).toEqual(BotBridge.toModelSelection(models[1]));
        expect(third.turn.message.text).toContain("after-same-provider-model");
        expect(yield* sessions.isLive(secondSession)).toBe(false);
        expect(new Set([firstSession, secondSession, thirdSession]).size).toBe(3);
        expect(resumes).toEqual([]);
        for (const sessionId of [secondSession, thirdSession]) {
          const open = opens.find(({ providerSessionId }) => sessionId === providerSessionId)!;
          expect(open.botPolicy).toBeDefined();
          expect(open.resumeFromSession).toBeUndefined();
          expect(open.initialNativeThreadId).toBeUndefined();
        }
        yield* finish(third);
        if (kind === "assigned") {
          yield* bots.unassignThread({
            threadId,
            expectedChatId: chat.id,
            expectedAuthorityEpoch: chat.authorityEpoch!,
            clientRequestId: key("model-test-unassign"),
          });
          expect((yield* records()).thread).toMatchObject({
            modelSelection: original.modelSelection,
            runtimeMode: original.runtimeMode,
            interactionMode: original.interactionMode,
            projectId: original.projectId,
            worktreePath: original.worktreePath,
            botAssigned: false,
          });
        }
      }).pipe(Effect.provide(runtime.layer));
    }).pipe(Effect.provide(node)),
);

it.effect(
  "rejects native deletion of Home, Job, and assigned threads even when deletion races assignment",
  () =>
    Effect.gen(function* () {
      const config = yield* makeConfig;
      const atProbe = yield* Deferred.make<void>();
      const release = yield* Deferred.make<void>();
      const gate = yield* Ref.make(false);
      const adapter = {
        ...adapters[0]!,
        botCapabilities: Effect.gen(function* () {
          if (yield* Ref.get(gate)) {
            yield* Deferred.succeed(atProbe, undefined);
            yield* Deferred.await(release);
          }
          return yield* verifiedBotCapabilities;
        }),
      };
      yield* Effect.gen(function* () {
        const bots = yield* getBots;
        const identity = yield* ServerEnvironment.ServerEnvironmentIdentity;
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        const {
          threadId,
          projection: {
            thread: { projectId },
          },
        } = yield* launchOrdinaryThread("assign-delete-race");
        const {
          bot,
          chats: [home],
        } = yield* bots.create({
          ...botInput(yield* identity.getEnvironmentId),
          workspaceMode: "project",
          projectId,
        });
        const job = yield* bots.createChat({ botId: bot.id, title: "Protected job" });
        const nativeDelete = (id: ThreadId, command: string) =>
          orchestrator
            .dispatch({
              type: "thread.delete",
              threadId: id,
              commandId: CommandId.make(command),
            })
            .pipe(Effect.flip);
        for (const chat of [home!, job]) {
          expect(yield* nativeDelete(chat.threadId, `native-delete-${chat.kind}`)).toMatchObject({
            cause: { code: "forbidden" },
          });
          expect(
            (yield* orchestrator.getThreadRecords(chat.threadId, [])).thread.deletedAt,
          ).toBeNull();
        }
        const {
          eligibleBots: [preview],
        } = yield* bots.listEligibleBotsForProject({ threadId });
        yield* Ref.set(gate, true);
        const assigning = yield* bots
          .assignThread({
            threadId,
            botId: bot.id,
            clientRequestId: BotClientRequestId.make("assign-delete-race"),
            expectedAuthorityEpoch: 0,
            expectedConfirmationVersion: preview!.confirmationVersion,
          })
          .pipe(Effect.forkScoped);
        yield* Deferred.await(atProbe);
        const deleting = yield* nativeDelete(threadId, "native-delete-racing-assignment").pipe(
          Effect.forkScoped({ startImmediately: true }),
        );
        expect(deleting.pollUnsafe()).toBeUndefined();
        yield* Deferred.succeed(release, undefined);
        const assigned = yield* Fiber.join(assigning);
        expect(assigned.assignment).toMatchObject({ threadId, botId: bot.id });
        expect(yield* Fiber.join(deleting)).toMatchObject({ cause: { code: "forbidden" } });
        expect(yield* nativeDelete(threadId, "native-delete-assigned")).toMatchObject({
          cause: { code: "forbidden" },
        });
        expect((yield* orchestrator.getThreadRecords(threadId, [])).thread).toMatchObject({
          botAssigned: true,
          deletedAt: null,
          authorityEpoch: assigned.authorityEpoch,
        });
      }).pipe(Effect.provide(harness(config, { adapters: [adapter, ...adapters.slice(1)] }).layer));
    }).pipe(Effect.provide(node)),
);

it.effect(
  "bulk sync skips busy, approval-only, and incompatible Jobs without changing their state",
  () =>
    Effect.gen(function* () {
      const config = yield* makeConfig;
      const incompatibleProject = ProjectId.make("migration-incompatible-project");
      const turns: McpToolkitSupport.ScriptedStartedTurn[] = [];
      const runtime = harness(config, {
        active: true,
        adapters: [scripted(0, config.baseDir, turns), scripted(1, config.baseDir, turns)],
        settings: {
          projectSettingsOverrides: {
            [incompatibleProject]: {
              providerInstances: { [models[1].providerInstanceId]: { enabled: false } },
            },
          },
        },
      });
      yield* Effect.gen(function* () {
        const bots = yield* getBots;
        const identity = yield* ServerEnvironment.ServerEnvironmentIdentity;
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
        const eventSink = yield* EventSink.EventSinkV2;
        const project = yield* initGitProject(incompatibleProject);
        const { bot } = yield* bots.create({
          ...botInput(yield* identity.getEnvironmentId),
          workspaceMode: "project",
          projectId: project.id,
        });
        const botId = bot.id;
        const idle = yield* bots.createChat({ botId, title: "Idle" });
        const busy = yield* bots.createChat({ botId, title: "Busy" });
        const pending = yield* bots.createChat({ botId, title: "Pending approval" });
        const incompatible = yield* bots.createChat({
          botId,
          projectId: project.id,
          title: "Incompatible",
        });
        const archived = yield* bots.createChat({ botId, title: "Archived" });
        yield* bots.archiveChat({ botId, chatId: archived.id });
        yield* bots.upsertAutomation({
          ...scheduled(botId),
          destination: { type: "job_chat", jobChatId: idle.id },
        });
        const beforeAutomations = (yield* bots.get({ botId })).automations;
        const send = (chatId: BotChatId, key: string) =>
          bots.sendChatMessage({
            botId,
            chatId,
            clientRequestId: BotClientRequestId.make(key),
            text: key,
          });
        yield* send(pending.id, "completed-before-approval");
        yield* worker.drain();
        const started = turns.find(({ turn }) => turn.threadId === pending.threadId)!;
        yield* finishTurn(started, "Finished");
        yield* waitFor(
          pending.threadId,
          0,
          (event) => event.type === "run.updated" && event.payload.status === "completed",
        );
        yield* worker.drain();
        const now = yield* DateTime.now;
        const approval = RuntimeRequestId.make("pending-without-active-run");
        yield* eventSink.write({
          events: [
            {
              id: EventId.make(approval),
              occurredAt: now,
              threadId: pending.threadId,
              type: "runtime-request.updated",
              payload: {
                id: approval,
                nodeId: started.turn.rootNodeId,
                providerTurnId: ProviderTurnId.make(`provider-turn:${started.turn.attemptId}`),
                nativeRequestRef: null,
                kind: "command",
                status: "pending",
                responseCapability: {
                  type: "live",
                  providerSessionId: started.turn.providerThread.providerSessionId!,
                },
                createdAt: now,
                resolvedAt: null,
              },
            },
          ],
        });
        expect(
          (yield* orchestrator.getThreadShell(pending.threadId))?.activityRunStatus,
        ).toBeNull();
        yield* send(busy.id, "busy-active");
        yield* worker.drain();
        yield* send(busy.id, "busy-queued");
        const fields = ["runs", "runtimeRequests", "providerSessions"] as const;
        const skipped = [busy, pending, incompatible, archived];
        const before = yield* Effect.forEach(skipped, ({ threadId }) =>
          orchestrator.getThreadRecords(threadId, fields),
        );
        expect(before[0]!.runs.map(({ status }) => status)).toEqual(["running", "queued"]);
        const updated = yield* bots.update({
          botId,
          defaultModelSelection: models[1],
          modelSyncScope: "home_and_idle_jobs",
        });
        expect(updated.authVersion).toBe(bot.authVersion);
        expect(updated.modelSync?.home).toBe("applied");
        expect(
          Object.fromEntries(updated.modelSync!.jobs.map(({ chatId, status }) => [chatId, status])),
        ).toEqual({
          [idle.id]: "synced",
          [busy.id]: "busy",
          [pending.id]: "pending_approval",
          [incompatible.id]: "incompatible",
        });
        expect(
          yield* Effect.forEach(skipped, ({ threadId }) =>
            orchestrator.getThreadRecords(threadId, fields),
          ),
        ).toEqual(before);
        const detail = yield* bots.get({ botId });
        expect(detail.automations).toEqual(beforeAutomations);
        for (const chat of skipped)
          expect(detail.chats.find(({ id }) => id === chat.id)?.frozenModelSelection).toEqual(
            models[0],
          );
        expect(detail.chats.find(({ id }) => id === idle.id)).toMatchObject({
          frozenModelSelection: models[1],
          threadId: idle.threadId,
          projectId: idle.projectId,
          permissionCeiling: idle.permissionCeiling,
        });
      }).pipe(Effect.provide(runtime.layer));
    }).pipe(Effect.provide(node)),
);

it.effect.each([
  { kind: "command", timing: "commit" },
  { kind: "command", timing: "worker query" },
  { kind: "user_input", timing: "commit" },
  { kind: "user_input", timing: "worker query" },
  { kind: "outbox", timing: "commit" },
  { kind: "parked", timing: "pre-check" },
  { kind: "parked", timing: "commit" },
] as const)("blocks Job migration on completed Worker $kind at $timing", ({ kind, timing }) =>
  Effect.gen(function* () {
    const config = yield* makeConfig;
    const turns: McpToolkitSupport.ScriptedStartedTurn[] = [];
    const adapter = scripted(0, config.baseDir, turns);
    let onProbe = Effect.void;
    const runtime = harness(config, {
      active: true,
      adapters: [
        {
          ...adapter,
          openSession: (input) =>
            adapter.openSession(input).pipe(
              Effect.map((session) => ({
                ...session,
                hasPendingBackgroundWorkForThread: () =>
                  Effect.suspend(() => onProbe).pipe(Effect.as(false)),
              })),
            ),
        },
        adapters[1]!,
      ],
    });
    yield* Effect.gen(function* () {
      const bots = yield* getBots;
      const identity = yield* ServerEnvironment.ServerEnvironmentIdentity;
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const eventSink = yield* EventSink.EventSinkV2;
      const outbox = yield* EffectOutbox.EffectOutboxV2;
      const effects = yield* EffectWorker.OrchestrationEffectWorkerV2;
      const workers = yield* makeWorkerStore;
      const { threadId: workerThreadId } = yield* launchOrdinaryThread("late-worker-projection");
      const { bot } = yield* bots.create(botInput(yield* identity.getEnvironmentId));
      const botId = bot.id;
      const job = yield* bots.createChat({ botId, title: "Job with a completed Worker" });
      const target = { botId, chatId: job.id };
      yield* bots.sendChatMessage({
        ...target,
        clientRequestId: BotClientRequestId.make("job-before-late-work"),
        text: "Set up the idle Job session",
      });
      yield* effects.drain();
      const started = turns.find(({ turn }) => turn.threadId === job.threadId)!;
      yield* finishTurn(started, "Idle Job");
      yield* waitFor(
        job.threadId,
        0,
        (event) => event.type === "run.updated" && event.payload.status === "completed",
      );
      yield* effects.drain();
      const now = yield* DateTime.now;
      const workerId = BotWorkerId.make("completed-with-late-work");
      yield* workers.insert(
        {
          id: workerId,
          botId,
          chatId: job.id,
          originThreadId: job.threadId,
          workerThreadId,
          taskId: null,
          title: "Completed Worker",
          providerInstanceId: models[0].providerInstanceId,
          model: models[0].model,
          permissionCeiling: "read-only",
          status: "completed",
          waitingReason: null,
          summary: null,
          worktreePath: null,
          branch: null,
          prUrl: null,
          reportedBackAt: null,
          createdAt: DateTime.formatIso(now),
          updatedAt: DateTime.formatIso(now),
          autonomousRunId: null,
          authVersion: bot.authVersion,
          toolAllowlist: { skills: [], mcpServers: [] },
          authorityRevoked: 0,
          commandId: null,
        },
        BotClientRequestId.make("completed-worker"),
      );
      const requestEvent = (
        kind: "command" | "user_input",
        status: "pending" | "cancelled",
        key: string,
      ) => ({
        id: EventId.make(`${key}:${status}`),
        occurredAt: now,
        threadId: workerThreadId,
        type: "runtime-request.updated" as const,
        payload: {
          id: RuntimeRequestId.make(key),
          nodeId: started.turn.rootNodeId,
          providerTurnId: null,
          nativeRequestRef: null,
          kind,
          status,
          responseCapability: { type: "not_resumable" as const, reason: "Completed Worker" },
          createdAt: now,
          resolvedAt: status === "pending" ? null : now,
        },
      });
      const subagentEvent = (parked: boolean, key: string): OrchestrationV2DomainEvent => ({
        id: EventId.make(`${key}:${parked}`),
        occurredAt: now,
        threadId: workerThreadId,
        type: "subagent.updated",
        payload: {
          id: NodeId.make(key),
          threadId: workerThreadId,
          runId: null,
          parentNodeId: started.turn.rootNodeId,
          origin: "provider_native",
          createdBy: "agent",
          driver: ProviderDriverKind.make("codex"),
          providerInstanceId: models[0].providerInstanceId,
          providerThreadId: null,
          childThreadId: null,
          nativeTaskRef: null,
          prompt: "Wait for further work",
          title: null,
          model: null,
          status: parked ? "idle" : "completed",
          ...(parked ? { parked: true } : {}),
          result: null,
          startedAt: now,
          completedAt: parked ? null : now,
          updatedAt: now,
        },
      });
      const pending = kind === "command" || kind === "user_input";
      const reason = pending ? "runtime_request_pending" : "worker_active";
      const detail = kind === "user_input" ? "Pending runtime request: user_input." : undefined;
      for (const bulk of [false, true]) {
        const key = `late-${kind}-${bulk ? "bulk" : "single"}`;
        const insert =
          kind === "outbox"
            ? outbox
                .enqueue([
                  {
                    id: key,
                    commandId: CommandId.make(key),
                    threadId: workerThreadId,
                    request: { type: "terminal.cleanup" },
                  },
                ])
                .pipe(Effect.orDie)
            : eventSink
                .write({
                  events: [
                    kind === "parked"
                      ? subagentEvent(true, key)
                      : requestEvent(kind, "pending", key),
                  ],
                })
                .pipe(Effect.asVoid, Effect.orDie);
        let probes = 0;
        let insertedAtWorkerQuery = false;
        // Land the request after any separate request read, just before the Worker busy query.
        const atWorkerQuery = Effect.provideService(Statement.CurrentTransformer, (statement) => {
          const [query] = statement.compile();
          if (
            timing !== "worker query" ||
            insertedAtWorkerQuery ||
            !query.includes("FROM y3_bot_workers AS worker") ||
            !query.includes("orchestration_v2_projection_runs AS run")
          )
            return Effect.succeed(statement);
          insertedAtWorkerQuery = true;
          return insert.pipe(Effect.as(statement));
        });
        if (timing === "pre-check") yield* insert;
        if (timing === "commit")
          onProbe = Effect.suspend(() => (++probes === 2 ? insert : Effect.void));
        if (bulk) {
          const updated = yield* bots
            .update({
              botId,
              defaultModelSelection: models[1],
              modelSyncScope: "home_and_idle_jobs",
            })
            .pipe(atWorkerQuery);
          expect(updated.modelSync?.jobs).toEqual([
            expect.objectContaining({
              chatId: job.id,
              status: kind === "command" ? "pending_approval" : "busy",
              reason: detail ?? reason,
            }),
          ]);
        } else {
          const error = yield* bots
            .migrateChatRuntime({ ...target, modelSelection: models[1] })
            .pipe(atWorkerQuery, Effect.flip);
          expect(error.blockingReasonCode).toBe(reason);
          expect(error.detail).toBe(detail);
        }
        if (timing === "commit") expect(probes).toBe(2);
        if (timing === "worker query") expect(insertedAtWorkerQuery).toBe(true);
        expect((yield* workers.find(botId, workerId))?.status).toBe("completed");
        expect((yield* orchestrator.getThreadShell(job.threadId))?.modelSelection).toEqual(
          BotBridge.toModelSelection(models[0]),
        );
        expect(
          (yield* bots.get({ botId })).chats.find(({ id }) => id === job.id)?.frozenModelSelection,
        ).toEqual(models[0]);
        onProbe = Effect.void;
        if (kind === "outbox") yield* effects.drain();
        else
          yield* eventSink.write({
            events: [
              kind === "parked" ? subagentEvent(false, key) : requestEvent(kind, "cancelled", key),
            ],
          });
      }
    }).pipe(Effect.provide(runtime.layer));
  }).pipe(Effect.provide(node)),
);

it.effect("keeps Bot title and tombstone write guards after disabling Bots", () =>
  Effect.gen(function* () {
    const config = yield* makeConfig;
    const regenerate = (threadId: ThreadId, suffix: string) =>
      ({
        type: "thread.metadata.update",
        threadId,
        commandId: CommandId.make(`regenerate:${threadId}:${suffix}`),
        regenerateTitle: true,
      }) as const;
    const { deleted, ordinary, owned, late } = yield* Effect.gen(function* () {
      const bots = yield* getBots;
      const identity = yield* ServerEnvironment.ServerEnvironmentIdentity;
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const { threadId: ordinary } = yield* launchOrdinaryThread("ordinary-after-bots-disabled");
      const host = yield* identity.getEnvironmentId;
      const { bot } = yield* bots.create(botInput(host));
      const { bot: live } = yield* bots.create(botInput(host, "Live Bot"));
      const { threadId: deleted } = yield* bots.createChat({ botId: bot.id });
      const { threadId: owned } = yield* bots.createChat({ botId: live.id });
      const start = regenerate(deleted, "before-delete");
      yield* orchestrator.dispatch(start);
      const late = {
        type: "thread.title.regeneration.complete",
        commandId: CommandId.make(`${start.commandId}:title-complete`),
        threadId: deleted,
        requestId: start.commandId,
        title: "Late title",
      } as const;
      yield* bots.remove({ botId: bot.id, confirmName: bot.name });
      for (const command of [regenerate(deleted, "after-delete"), late]) {
        expect(yield* Effect.flip(orchestrator.dispatch(command))).toMatchObject({
          cause: { code: "deleted" },
        });
      }
      const sql = yield* SqlClient.SqlClient;
      yield* sql`DROP TRIGGER y3_bot_reject_non_drain_receipt`;
      yield* sql`DELETE FROM y3_bot_migrations WHERE version = 24`;
      return { deleted, ordinary, owned, late };
    }).pipe(Effect.provide(harness(config).layer), Effect.scoped);

    yield* Effect.gen(function* () {
      expect(yield* BotService.BotService).toBeNull();
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const eventSink = yield* EventSink.EventSinkV2;
      const receipts = yield* CommandReceiptStore.CommandReceiptStoreV2;
      const allocator = yield* IdAllocator.IdAllocatorV2;
      const now = yield* DateTime.now;
      const cursor = yield* eventSink.latestSequence({ threadId: deleted });
      const visit = (threadId: ThreadId) =>
        ({
          type: "thread.visit",
          threadId,
          commandId: CommandId.make(`visit-after-disable:${threadId}`),
          visitedAt: DateTime.formatIso(now),
        }) as const;
      const ordinaryCursor = yield* eventSink.latestSequence({ threadId: ordinary });
      yield* orchestrator.dispatch(visit(ordinary));
      expect(yield* eventSink.latestSequence({ threadId: ordinary })).toBeGreaterThan(
        ordinaryCursor,
      );
      expect(Option.isSome(yield* receipts.getByCommandId(visit(ordinary).commandId))).toBe(true);
      const threads = yield* ThreadManagementService.ThreadManagementService;
      for (const command of [visit(deleted), regenerate(deleted, "after-disable"), late]) {
        expect(yield* Effect.flip(orchestrator.dispatch(command))).toMatchObject({
          cause: { code: "deleted" },
        });
      }
      const rename = (threadId: ThreadId) =>
        ({
          type: "thread.metadata.update",
          commandId: CommandId.make(`rename-after-disable:${threadId}`),
          threadId,
          title: "Renamed after disabling Bots",
        }) as const;
      for (const command of [rename(owned), regenerate(owned, "after-disable")]) {
        expect(yield* Effect.flip(threads.dispatch(command))).toMatchObject({
          cause: { code: "disabled" },
        });
        expect(yield* Effect.flip(orchestrator.dispatch(command))).toMatchObject({
          cause: { code: "disabled" },
        });
      }
      yield* threads.dispatch(rename(ordinary));
      expect((yield* orchestrator.getThreadRecords(ordinary, [])).thread.title).toBe(
        rename(ordinary).title,
      );

      const event = {
        id: yield* allocator.allocate.event({ threadId: deleted }),
        threadId: deleted,
        type: "thread.visit-recorded",
        occurredAt: now,
        payload: { lastVisitedAt: now },
      } satisfies OrchestrationV2DomainEvent;
      expect(yield* Effect.flip(eventSink.write({ events: [event] }))).toMatchObject({
        _tag: "EventSinkWriteError",
      });
      const rejected = CommandId.make("receipt-after-disable");
      expect(
        yield* Effect.flip(
          eventSink.commitRejectedCommand({
            commandId: rejected,
            threadId: deleted,
            commandType: "thread.visit",
            rejectedAt: now,
            error: "late rejection",
          }),
        ),
      ).toMatchObject({ _tag: "EventSinkWriteError" });
      for (const commandId of [visit(deleted).commandId, rejected]) {
        expect(Option.isNone(yield* receipts.getByCommandId(commandId))).toBe(true);
      }
      expect(yield* eventSink.latestSequence({ threadId: deleted })).toBe(cursor);
    }).pipe(Effect.provide(harness({ ...config, botsEnabled: false }).layer), Effect.scoped);
  }).pipe(Effect.provide(node)),
);

it.effect("releases a shared provider session when one attachment is a Bot tombstone", () =>
  Effect.gen(function* () {
    const config = yield* makeConfig;
    const runtime = harness(config, { adapters: [scripted(0, config.baseDir, [])] });
    yield* Effect.gen(function* () {
      const bots = yield* getBots;
      const identity = yield* ServerEnvironment.ServerEnvironmentIdentity;
      const manager = yield* ProviderSessionManager.ProviderSessionManagerV2;
      const eventSink = yield* EventSink.EventSinkV2;
      const bridge = yield* BotBridge.BotExecutionBridge;
      const { threadId: ordinary } = yield* launchOrdinaryThread("ordinary-release-sibling");
      const {
        bot,
        chats: [home],
      } = yield* bots.create(botInput(yield* identity.getEnvironmentId));
      const deleted = home!.threadId;
      const providerSessionId = ProviderSessionId.make("shared-session-with-deleted-bot");
      const open = (threadId: ThreadId) =>
        manager.open({
          threadId,
          providerSessionId,
          modelSelection: BotBridge.toModelSelection(models[0]),
          runtimePolicy: {
            runtimeMode: "approval-required",
            interactionMode: "default",
            cwd: config.baseDir,
          },
        });

      const ordinarySession = yield* open(ordinary);
      // Recreate a lingering mixed attachment without changing current Bot isolation policy.
      const ownsThread = bridge.ownsThread;
      const ownership = vi
        .spyOn(bridge, "ownsThread")
        .mockImplementation((threadId) =>
          threadId === deleted ? Effect.succeed(false) : ownsThread(threadId),
        );
      const botSession = yield* open(deleted).pipe(
        Effect.ensuring(
          Effect.sync(() => {
            ownership.mockRestore();
          }),
        ),
      );
      expect(botSession).toBe(ordinarySession);
      yield* bots.remove({ botId: bot.id, confirmName: bot.name });
      const deletedCursor = yield* eventSink.latestSequence({ threadId: deleted });
      const ordinaryCursor = yield* eventSink.latestSequence({ threadId: ordinary });

      yield* manager.release({ providerSessionId, reason: "idle_timeout" });
      expect(yield* eventSink.latestSequence({ threadId: deleted })).toBe(deletedCursor);
      const releases = yield* eventSink
        .stream({
          threadId: ordinary,
          afterSequence: ordinaryCursor,
          throughSequence: yield* eventSink.latestSequence({ threadId: ordinary }),
          eventType: "provider-session.updated",
        })
        .pipe(Stream.runCollect);
      expect(releases).toMatchObject([
        {
          event: {
            type: "provider-session.updated",
            payload: { id: providerSessionId, status: "stopped" },
          },
        },
      ]);
    }).pipe(Effect.provide(runtime.layer), Effect.scoped);
  }).pipe(Effect.provide(node)),
);

it.effect.each([true, false])(
  "recovers ready sessions without writing to a Bot tombstone (Bots enabled: %s)",
  (botsEnabled) =>
    Effect.gen(function* () {
      const config = yield* makeConfig;
      const { deleted, ordinary } = yield* Effect.gen(function* () {
        const bots = yield* getBots;
        const identity = yield* ServerEnvironment.ServerEnvironmentIdentity;
        const { threadId: ordinary } = yield* launchOrdinaryThread("ordinary-recovery-sibling");
        const {
          bot,
          chats: [home],
        } = yield* bots.create(botInput(yield* identity.getEnvironmentId));
        const deleted = home!.threadId;
        const eventSink = yield* EventSink.EventSinkV2;
        const allocator = yield* IdAllocator.IdAllocatorV2;
        const now = yield* DateTime.now;
        const driver = ProviderDriverKind.make("codex");
        const { providerInstanceId, model } = models[0];
        for (const threadId of [deleted, ordinary]) {
          yield* eventSink.write({
            events: [
              {
                id: yield* allocator.allocate.event({ threadId }),
                type: "provider-session.attached",
                threadId,
                driver,
                providerInstanceId,
                occurredAt: now,
                payload: {
                  id: ProviderSessionId.make(`recovery:${threadId}`),
                  driver,
                  providerInstanceId,
                  status: "ready",
                  cwd: config.baseDir,
                  model,
                  capabilities: CodexProviderCapabilities,
                  createdAt: now,
                  updatedAt: now,
                  lastError: null,
                },
              },
            ],
          });
        }
        yield* bots.remove({ botId: bot.id, confirmName: bot.name });
        return { deleted, ordinary };
      }).pipe(Effect.provide(harness(config).layer), Effect.scoped);

      yield* Effect.gen(function* () {
        const recovery = yield* ProviderRuntimeRecoveryService.ProviderRuntimeRecoveryService;
        const projections = yield* ProjectionStore.ProjectionStoreV2;
        const eventSink = yield* EventSink.EventSinkV2;
        const sql = yield* SqlClient.SqlClient;
        const deletedReceipts = sql<{ count: number }>`
          SELECT count(*) AS count FROM orchestration_command_receipts
          WHERE aggregate_kind = 'thread' AND aggregate_id = ${deleted}
        `;
        const cursor = yield* eventSink.latestSequence({ threadId: deleted });
        const receipts = yield* deletedReceipts;
        const ordinaryCursor = yield* eventSink.latestSequence({ threadId: ordinary });
        expect(yield* projections.getRecoveryThreadIds("runtime")).toEqual([ordinary]);
        expect(
          (yield* projections.getRuntimeRecoveryProjection(ordinary)).providerSessions,
        ).toMatchObject([{ status: "ready" }]);

        expect(yield* recovery.recover).toMatchObject({ stoppedSessions: 1 });

        const updates = yield* eventSink
          .stream({
            threadId: ordinary,
            afterSequence: ordinaryCursor,
            throughSequence: yield* eventSink.latestSequence({ threadId: ordinary }),
            eventType: "provider-session.updated",
          })
          .pipe(Stream.runCollect);
        expect(updates).toMatchObject([
          { event: { payload: { id: `recovery:${ordinary}`, status: "stopped" } } },
        ]);
        expect(yield* eventSink.latestSequence({ threadId: deleted })).toBe(cursor);
        expect(yield* deletedReceipts).toEqual(receipts);
      }).pipe(Effect.provide(harness({ ...config, botsEnabled }).layer), Effect.scoped);
    }).pipe(Effect.provide(node)),
);

it.effect.each(["permissions", "archive-and-restore"] as const)(
  "rejects an ordinary Bot message admitted before %s changed its authority",
  (change) =>
    Effect.gen(function* () {
      const config = yield* makeConfig;
      let onRevoked: ((threadId: ThreadId) => Effect.Effect<void>) | undefined;
      const runtime = harness(config, {
        onMcpThreadRevoked: (id) => onRevoked?.(id) ?? Effect.void,
      });
      yield* Effect.gen(function* () {
        const bots = yield* getBots;
        const identity = yield* ServerEnvironment.ServerEnvironmentIdentity;
        const threads = yield* ThreadManagementService.ThreadManagementService;
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        const eventSink = yield* EventSink.EventSinkV2;
        const receipts = yield* CommandReceiptStore.CommandReceiptStoreV2;
        const sql = yield* SqlClient.SqlClient;
        const { bot } = yield* bots.create({
          ...botInput(yield* identity.getEnvironmentId),
          permissionCeiling: "approval-required",
        });
        const chat = yield* bots.createChat({ botId: bot.id, title: "Racing admission" });
        const command = nativeMessage(chat.threadId, "admitted-before-revocation");
        const planned = yield* Deferred.make<void>();
        const revoked = yield* Deferred.make<void>();
        if (change === "permissions")
          onRevoked = (id) =>
            id === chat.threadId
              ? Deferred.succeed(revoked, undefined).pipe(Effect.asVoid)
              : Effect.void;
        const commit = eventSink.commitCommand;
        const spy = vi
          .spyOn(eventSink, "commitCommand")
          .mockImplementation((input) =>
            input.commandId === command.commandId
              ? Deferred.succeed(planned, undefined).pipe(
                  Effect.andThen(Deferred.await(revoked)),
                  Effect.andThen(commit(input)),
                )
              : commit(input),
          );
        yield* Effect.gen(function* () {
          const dispatch = yield* threads.dispatch(command).pipe(Effect.result, Effect.forkScoped);
          yield* Deferred.await(planned);
          if (change === "permissions") {
            yield* bots.update({ botId: bot.id, permissionCeiling: "read-only" });
          } else {
            const input = { botId: bot.id, chatId: chat.id };
            yield* bots.archiveChat(input);
            yield* bots.restoreChat(input);
          }
          yield* Deferred.succeed(revoked, undefined);
          expect(yield* Fiber.join(dispatch)).toMatchObject({
            _tag: "Failure",
            failure: { cause: { cause: { code: "forbidden" } } },
          });
          expect(yield* receipts.getByCommandId(command.commandId)).toEqual(Option.none());
          expect(
            yield* sql`SELECT message_id FROM y3_bot_native_message_authorizations
          WHERE thread_id = ${chat.threadId}`,
          ).toEqual([]);
          expect(
            (yield* orchestrator.getThreadRecords(chat.threadId, ["messages"])).messages,
          ).toEqual([]);
        }).pipe(Effect.ensuring(Effect.sync(() => spy.mockRestore())));
      }).pipe(Effect.provide(runtime.layer), Effect.scoped);
    }).pipe(Effect.provide(node)),
);

it.effect("rechecks a Bot tombstone inside the event transaction after command planning", () =>
  Effect.gen(function* () {
    const config = yield* makeConfig;
    yield* Effect.gen(function* () {
      const bots = yield* getBots;
      const identity = yield* ServerEnvironment.ServerEnvironmentIdentity;
      const eventSink = yield* EventSink.EventSinkV2;
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const receipts = yield* CommandReceiptStore.CommandReceiptStoreV2;
      const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
      const { bot } = yield* bots.create(botInput(yield* identity.getEnvironmentId));
      const job = yield* bots.createChat({ botId: bot.id, title: "Original Job title" });
      const threadId = job.threadId;
      yield* worker.drain();
      const cursor = yield* orchestrator.getThreadEventSequence(threadId);
      const commandId = CommandId.make("racing-bot-mutation");
      const receiptOnlyId = CommandId.make("racing-bot-receipt");
      const visitId = CommandId.make("deleted-bot-visit");
      const planned = yield* Deferred.make<ReadonlyArray<OrchestrationV2DomainEvent>>();
      const deleted = yield* Deferred.make<void>();
      const commit = eventSink.commitCommand;
      const spy = vi
        .spyOn(eventSink, "commitCommand")
        .mockImplementation((input) =>
          input.commandId === commandId
            ? Deferred.succeed(planned, input.events).pipe(
                Effect.andThen(Deferred.await(deleted)),
                Effect.andThen(commit(input)),
              )
            : commit(input),
        );
      yield* Effect.gen(function* () {
        const dispatch = yield* orchestrator
          .dispatch({
            type: "thread.metadata.update",
            commandId,
            threadId,
            title: "Too late to rename",
          })
          .pipe(Effect.flip, Effect.forkScoped);
        const [event] = yield* Deferred.await(planned);
        if (event?.type !== "thread.metadata-updated") throw new Error("Expected a rename plan");
        const workerReady = yield* Deferred.make<void>();
        const background = yield* Deferred.succeed(workerReady, undefined).pipe(
          Effect.andThen(Deferred.await(deleted)),
          Effect.andThen(
            eventSink.write({
              events: [{ ...event, payload: { ...event.payload, title: job.title } }],
            }),
          ),
          Effect.result,
          Effect.forkScoped,
        );
        yield* Deferred.await(workerReady);
        // The public removal's Stop takes the lock held by the paused dispatch. Commit just
        // the same tombstone transaction here to exercise the race at the storage boundary.
        yield* Effect.gen(function* () {
          const store = yield* BotStore.BotStore;
          yield* store.permanentlyDelete(bot, bot.updatedAt);
        }).pipe(Effect.provide(BotStore.layer));
        yield* Deferred.succeed(deleted, undefined);
        expect(yield* Fiber.join(dispatch)).toMatchObject({
          cause: { cause: { code: "deleted", botId: bot.id } },
        });
        expect(yield* Fiber.join(background)).toMatchObject({
          _tag: "Failure",
          failure: { _tag: "EventSinkWriteError" },
        });
        expect(
          yield* Effect.result(
            eventSink.commitRejectedCommand({
              commandId: receiptOnlyId,
              threadId,
              commandType: "thread.metadata.update",
              rejectedAt: yield* DateTime.now,
              error: "A late rejection",
            }),
          ),
        ).toMatchObject({ _tag: "Failure" });
        const visit = yield* Effect.flip(
          orchestrator.dispatch({
            type: "thread.visit",
            threadId,
            commandId: visitId,
            visitedAt: bot.updatedAt,
          }),
        );
        expect(visit).toMatchObject({ cause: { code: "deleted", botId: bot.id } });
        const bridge = yield* BotBridge.BotExecutionBridge;
        const oldAuthority = yield* Effect.flip(bridge.tools(threadId, "approval-required"));
        expect(oldAuthority).toMatchObject({ code: "deleted", botId: bot.id });
        expect(yield* orchestrator.getThreadEventSequence(threadId)).toBe(cursor);
        for (const deniedId of [commandId, receiptOnlyId, visitId]) {
          expect(Option.isNone(yield* receipts.getByCommandId(deniedId))).toBe(true);
        }
      }).pipe(
        Effect.ensuring(
          Effect.sync(() => {
            spy.mockRestore();
          }),
        ),
      );
    }).pipe(Effect.provide(harness(config).layer), Effect.scoped);
  }).pipe(Effect.provide(node)),
);

it.effect("blocks Claude Bot creation, chat launch and turns when provider sign-in expires", () =>
  Effect.gen(function* () {
    const config = yield* makeConfig;
    const auth = yield* Ref.make<"authenticated" | "unauthenticated" | "network_error">(
      "authenticated",
    );
    const turns: McpToolkitSupport.ScriptedStartedTurn[] = [];
    const adapter = {
      ...scripted(1, config.baseDir, turns),
      botCapabilities: Effect.zipWith(
        verifiedBotCapabilities,
        Ref.get(auth),
        (capability, authState) => ({
          ...capability,
          authState,
        }),
      ),
    };
    yield* Effect.gen(function* () {
      const bots = yield* getBots;
      const identity = yield* ServerEnvironment.ServerEnvironmentIdentity;
      const input = {
        ...botInput(yield* identity.getEnvironmentId),
        defaultModelSelection: models[1],
      };
      const {
        bot,
        chats: [home],
      } = yield* bots.create(input);
      const botId = bot.id;
      expect((yield* bots.list()).bots[0]).toMatchObject({ runState: "idle" });
      const events = yield* Queue.unbounded<Stream.Success<typeof bots.subscribeIndex>>();
      yield* bots.subscribeIndex.pipe(
        Stream.runForEach((event) => Queue.offer(events, event)),
        Effect.forkScoped,
      );
      expect(yield* Queue.take(events)).toMatchObject({ type: "snapshot" });
      yield* Ref.set(auth, "unauthenticated");
      const threads = yield* ThreadManagementService.ThreadManagementService;
      const nativeSend = yield* Effect.flip(
        threads.dispatch(nativeMessage(home!.threadId, "signed-out-native")),
      );
      expect(nativeSend).toMatchObject({ cause: { reason: "provider_unauthenticated" } });
      const delta = yield* Stream.fromQueue(events).pipe(
        Stream.filter(
          (event) =>
            event.type === "delta" &&
            event.upserted.some(
              (summary) => summary.id === botId && summary.runState === "auth_pending",
            ),
        ),
        Stream.runHead,
      );
      expect(Option.isSome(delta)).toBe(true);
      expect((yield* bots.list()).bots[0]).toMatchObject({
        runState: "auth_pending",
        capabilityReason: "provider_unauthenticated",
      });
      expect(yield* bots.get({ botId })).toMatchObject({
        capabilityReason: "provider_unauthenticated",
      });
      const failures: readonly Effect.Effect<unknown, Y3BotsError>[] = [
        bots.create({ ...input, name: "Signed-out Bot" }),
        bots.createChat({ botId, title: "Blocked job" }),
        bots.sendChatMessage({
          botId,
          chatId: home!.id,
          clientRequestId: BotClientRequestId.make("signed-out"),
          text: "Do not start",
        }),
        bots.resume({ botId }),
      ];
      for (const operation of failures) {
        const failure = yield* Effect.result(operation);
        expect(failure).toMatchObject({
          _tag: "Failure",
          failure: { code: "unavailable", reason: "provider_unauthenticated" },
        });
      }
      expect(turns).toHaveLength(0);
      yield* Ref.set(auth, "network_error");
      expect((yield* bots.list()).bots[0]).toMatchObject({
        runState: "error",
        capabilityReason: "provider_network_error",
      });
      yield* Stream.fromQueue(events).pipe(
        Stream.filter(
          (event) =>
            event.type === "delta" &&
            event.upserted.some(
              ({ capabilityReason }) => capabilityReason === "provider_network_error",
            ),
        ),
        Stream.runHead,
      );
      yield* bots.archive({ botId });
      expect(yield* Queue.take(events)).toMatchObject({ type: "delta", removed: [botId] });
      yield* Ref.set(auth, "unauthenticated");
      expect((yield* bots.list()).bots[0]).toMatchObject({
        status: "archived",
        capabilityReason: "provider_unauthenticated",
      });
      expect(yield* bots.get({ botId })).toMatchObject({
        capabilityReason: "provider_unauthenticated",
      });
      expect(yield* Queue.take(events)).toMatchObject({ type: "delta", availabilityChanged: true });
      const archivedIndex = yield* Queue.unbounded<Stream.Success<typeof bots.subscribeIndex>>();
      yield* bots.subscribeIndex.pipe(
        Stream.runForEach((event) => Queue.offer(archivedIndex, event)),
        Effect.forkScoped,
      );
      expect(yield* Queue.take(archivedIndex)).toMatchObject({ type: "snapshot", bots: [] });
      yield* Ref.set(auth, "authenticated");
      const bridge = yield* BotBridge.BotExecutionBridge;
      expect(
        yield* bridge.capability({
          model: { instanceId: models[1].providerInstanceId, model: models[1].model },
          ceiling: bot.permissionCeiling,
          mcpServers: bot.enabledMcpServers,
        }),
      ).toBe("supported");
      expect(yield* Queue.take(archivedIndex)).toMatchObject({
        type: "delta",
        availabilityChanged: true,
        upserted: [],
        removed: [],
      });
      expect((yield* bots.list()).bots[0]?.capabilityReason).toBeUndefined();
      expect((yield* bots.get({ botId })).capabilityReason).toBeUndefined();
      expect(yield* bots.restore({ botId })).toMatchObject({ status: "active" });
    }).pipe(Effect.provide(harness(config, { adapters: [adapter], active: true }).layer));
  }).pipe(Effect.provide(node)),
);

it.effect(
  "fires a Bot automation through the real scheduler and preserves its single slot after restart",
  () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(Date.parse("2026-08-03T00:59:55Z"));
      const config = yield* makeConfig;
      const schedulerTicked = yield* Queue.unbounded<void>();
      const turns: McpToolkitSupport.ScriptedStartedTurn[] = [];
      const schedulerOptions = { schedulerTicked, adapters: [scripted(0, config.baseDir, turns)] };
      const first = yield* Effect.gen(function* () {
        const bots = yield* getBots;
        const effectWorker = yield* EffectWorker.OrchestrationEffectWorkerV2;
        const identity = yield* ServerEnvironment.ServerEnvironmentIdentity;
        yield* Queue.take(schedulerTicked);
        const { bot } = yield* bots.create(botInput(yield* identity.getEnvironmentId));
        const input = scheduled(bot.id);
        const automation = yield* bots.upsertAutomation(input);
        const query = { botId: bot.id };
        expect((yield* bots.listRuns(query)).items).toEqual([]);
        yield* TestClock.adjust("5 seconds");
        yield* Queue.take(schedulerTicked);
        const runs = (yield* bots.listRuns(query)).items;
        expect(runs).toHaveLength(1);
        const [run] = runs;
        expect(run).toMatchObject({ triggerKind: "scheduled", automationId: automation.id });
        expect(run!.configSnapshot).toMatchObject({
          scheduledFor: "2026-08-03T01:00:00.000Z",
          timezone: "Asia/Shanghai",
          prompt: input.prompt,
        });
        yield* effectWorker.drain();
        expect(turns.map(({ turn }) => turn.message.messageId)).toEqual([run!.messageId]);
        yield* finishTurn(turns[0]!, "Scheduled work finished");
        yield* waitFor(
          run!.targetThreadId,
          0,
          (event) => event.type === "run.updated" && event.payload.status === "completed",
        );
        yield* effectWorker.drain();
        yield* bots.upsertAutomation({
          ...input,
          id: automation.id,
          prompt: "Changed for tomorrow",
        });
        yield* TestClock.adjust("5 seconds");
        yield* Queue.take(schedulerTicked);
        expect(
          (yield* bots.listRuns(query)).items.map(({ id, configSnapshot }) => ({
            id,
            configSnapshot,
          })),
        ).toEqual([{ id: run!.id, configSnapshot: run!.configSnapshot }]);
        return run!;
      }).pipe(Effect.provide(harness(config, schedulerOptions).layer), Effect.scoped);
      yield* Effect.gen(function* () {
        const bots = yield* getBots;
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        yield* Queue.take(schedulerTicked);
        yield* TestClock.adjust("5 seconds");
        yield* Queue.take(schedulerTicked);
        expect(
          (yield* bots.listRuns({ botId: first.botId })).items.map(({ id, configSnapshot }) => ({
            id,
            configSnapshot,
          })),
        ).toEqual([{ id: first.id, configSnapshot: first.configSnapshot }]);
        const history = yield* orchestrator.getThreadRecords(first.targetThreadId, ["messages"]);
        expect(history.messages.filter(({ role }) => role === "user").map(({ id }) => id)).toEqual([
          first.messageId,
        ]);
        expect(turns.map(({ turn }) => turn.message.messageId)).toEqual([first.messageId]);
      }).pipe(Effect.provide(harness(config, schedulerOptions).layer), Effect.scoped);
    }).pipe(Effect.provide(node)),
);

it.effect.each(["before", "after"] as const)(
  "restarts %s the dispatch receipt without duplicating an occurrence",
  (dispatchCrash) =>
    Effect.gen(function* () {
      yield* TestClock.setTime(Date.parse("2026-08-03T00:59:00Z"));
      const config = yield* makeConfig;
      const interrupted = harness(config, { dispatchCrash });
      const claim = yield* Effect.gen(function* () {
        const bots = yield* getBots;
        const identity = yield* ServerEnvironment.ServerEnvironmentIdentity;
        const receipts = yield* CommandReceiptStore.CommandReceiptStoreV2;
        const { bot } = yield* bots.create(botInput(yield* identity.getEnvironmentId));
        const automation = yield* bots.upsertAutomation(scheduled(bot.id));
        yield* TestClock.adjust("1 minute");
        yield* interrupted.tick;
        const [claimed] = (yield* bots.listRuns({ botId: bot.id })).items;
        expect(claimed).toMatchObject({ automationId: automation.id, status: "running" });
        expect(Option.isSome(yield* receipts.getByCommandId(claimed!.commandId))).toBe(
          dispatchCrash === "after",
        );
        return claimed!;
      }).pipe(Effect.provide(interrupted.layer), Effect.scoped);

      const restarted = harness(config);
      yield* Effect.gen(function* () {
        const bots = yield* getBots;
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        yield* restarted.tick;
        yield* restarted.tick;
        expect(restarted.dispatches).toEqual(dispatchCrash === "before" ? [claim.commandId] : []);
        expect(
          (yield* bots.listRuns({ botId: claim.botId })).items.map(({ id, occurrenceId }) => ({
            id,
            occurrenceId,
          })),
        ).toEqual([{ id: claim.id, occurrenceId: claim.occurrenceId }]);
        const projection = yield* orchestrator.getThreadRecords(claim.targetThreadId, [
          "messages",
          "runs",
        ]);
        expect(
          projection.messages.filter(({ role }) => role === "user").map(({ id }) => id),
        ).toEqual([claim.messageId]);
        expect(projection.runs.map(({ userMessageId }) => userMessageId)).toEqual([
          claim.messageId,
        ]);
      }).pipe(Effect.provide(restarted.layer), Effect.scoped);
    }).pipe(Effect.provide(node)),
);

it.effect(
  "records expired slots as skipped without backfilling and admits a fresh manual run",
  () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(Date.parse("2026-08-03T00:59:00Z"));
      const config = yield* makeConfig;
      const { bot, automation } = yield* Effect.gen(function* () {
        const bots = yield* getBots;
        const identity = yield* ServerEnvironment.ServerEnvironmentIdentity;
        const { bot } = yield* bots.create(botInput(yield* identity.getEnvironmentId));
        return { bot, automation: yield* bots.upsertAutomation(scheduled(bot.id)) };
      }).pipe(Effect.provide(harness(config).layer), Effect.scoped);
      yield* TestClock.adjust("49 hours");
      const restarted = harness(config);
      yield* Effect.gen(function* () {
        const bots = yield* getBots;
        yield* restarted.tick;
        yield* restarted.tick;
        const query = { botId: bot.id, automationId: automation.id };
        const [missed] = (yield* bots.listRuns(query)).items;
        expect(missed).toMatchObject({
          status: "skipped",
          triggerKind: "scheduled",
          errorMessage: null,
        });
        expect(missed?.configSnapshot.scheduledFor).toBe(automation.nextRunAt);
        const tasks = (yield* bots.listTasks(query)).items;
        expect(
          tasks.filter((task) => task.kind === "run" && task.run.id === missed?.id),
        ).toMatchObject([
          { run: { resultSummary: expect.stringContaining("start window elapsed") } },
        ]);
        expect(restarted.dispatches).toEqual([]);
        expect((yield* bots.get(query)).automations[0]?.nextRunAt).toBe("2026-08-06T01:00:00.000Z");
        const fresh = yield* bots.runAutomationNow({
          ...query,
          clientRequestId: BotClientRequestId.make(missed!.occurrenceId),
        });
        expect(fresh).toMatchObject({ status: "running", triggerKind: "manual" });
        expect(fresh.occurrenceId).not.toBe(missed?.occurrenceId);
        expect(fresh.id).not.toBe(missed?.id);
        expect((yield* bots.listRuns(query)).items).toHaveLength(2);
      }).pipe(Effect.provide(restarted.layer), Effect.scoped);
    }).pipe(Effect.provide(node)),
);

it.effect("rejects a stale Bot authorization update without re-granting revoked access", () =>
  Effect.gen(function* () {
    const config = yield* makeConfig;
    yield* Effect.gen(function* () {
      const bots = yield* getBots;
      const identity = yield* ServerEnvironment.ServerEnvironmentIdentity;
      const { bot } = yield* bots.create({
        ...botInput(yield* identity.getEnvironmentId),
        permissionCeiling: "approval-required",
        enabledSkills: ["inventory"],
        enabledMcpServers: ["inventory-mcp"],
      });
      const revoked = yield* bots.update({
        botId: bot.id,
        expectedAuthVersion: bot.authVersion,
        permissionCeiling: "read-only",
        enabledSkills: [],
        enabledMcpServers: [],
      });
      expect(revoked.authVersion).toBe(bot.authVersion + 1);
      yield* expectCode(
        bots.update({
          botId: bot.id,
          expectedAuthVersion: bot.authVersion,
          permissionCeiling: bot.permissionCeiling,
          enabledSkills: bot.enabledSkills,
          enabledMcpServers: bot.enabledMcpServers,
        }),
        "conflict",
      );
      expect((yield* bots.get({ botId: bot.id })).bot).toEqual(revoked);
    }).pipe(
      Effect.provide(
        harness(config, {
          settings: {
            mcpServers: {
              "inventory-mcp": fixtureMcpHttp,
            },
          },
        }).layer,
      ),
    );
  }).pipe(Effect.provide(node)),
);

it.effect("keeps a paused Bot automation disabled when its prompt is edited", () =>
  Effect.gen(function* () {
    const config = yield* makeConfig;
    yield* Effect.gen(function* () {
      const bots = yield* getBots;
      const identity = yield* ServerEnvironment.ServerEnvironmentIdentity;
      const { bot } = yield* bots.create(botInput(yield* identity.getEnvironmentId));
      const { enabled: _enabled, ...input } = scheduled(bot.id);
      const automation = yield* bots.upsertAutomation(input);
      expect(automation.enabled).toBe(true);
      yield* bots.setAutomationEnabled({
        botId: bot.id,
        automationId: automation.id,
        enabled: false,
      });
      const edited = yield* bots.upsertAutomation({
        ...input,
        id: automation.id,
        prompt: "New prompt",
      });
      expect(edited).toMatchObject({ enabled: false, nextRunAt: null, prompt: "New prompt" });
      const legacyEdit = yield* bots.upsertAutomation({
        ...input,
        id: automation.id,
        enabled: true,
      });
      expect(legacyEdit.enabled).toBe(false);
      expect((yield* bots.get({ botId: bot.id })).automations).toMatchObject([legacyEdit]);
    }).pipe(Effect.provide(harness(config).layer));
  }).pipe(Effect.provide(node)),
);

it.effect(
  "titles unnamed Job Chats from native and Bot sends and syncs regeneration to peers",
  () =>
    Effect.gen(function* () {
      const config = yield* makeConfig;
      const regenerated = "Full regenerated title: " + "detail ".repeat(35).trimEnd();
      const runtime = harness(config, {
        active: true,
        generateThreadTitle: ({ message, previousTitle }) =>
          Effect.succeed({
            title: previousTitle === undefined ? `Generated: ${message}` : regenerated,
          }),
      });
      yield* Effect.gen(function* () {
        const bots = yield* getBots;
        const identity = yield* ServerEnvironment.ServerEnvironmentIdentity;
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        const threads = yield* ThreadManagementService.ThreadManagementService;
        const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
        const { bot } = yield* bots.create(botInput(yield* identity.getEnvironmentId));
        const botId = bot.id;
        const creator = yield* RpcTest.makeClient(Y3BotsRpcGroup);
        const peer = yield* RpcTest.makeClient(Y3BotsRpcGroup);
        const native = yield* creator[rpc.createChat]({ botId });
        const direct = yield* creator[rpc.createChat]({ botId });
        const named = yield* creator[rpc.createChat]({ botId, title: "Home" });
        const automationChat = yield* creator[rpc.createChat]({ botId });
        const definition = scheduled(botId);
        const automation = yield* bots.upsertAutomation({
          ...definition,
          destination: { type: "job_chat", jobChatId: automationChat.id },
        });
        yield* bots.upsertAutomation({
          ...definition,
          name: "Named automation",
          destination: { type: "job_chat", jobChatTitle: "Pinned automation title" },
        });
        const namedAutomationChat = (yield* bots.get({ botId })).chats.find(
          ({ title }) => title === "Pinned automation title",
        )!;
        const readThread = (threadId: ThreadId) =>
          orchestrator.getThreadRecords(threadId, []).pipe(Effect.map(({ thread }) => thread));
        for (const chat of [native, direct]) {
          expect(chat.title).toBe("New thread");
          expect(yield* readThread(chat.threadId)).toMatchObject({
            title: "New thread",
            titleRenamed: false,
          });
        }
        expect(yield* readThread(named.threadId)).toMatchObject({
          title: "Home",
          titleRenamed: true,
        });

        expect(yield* readThread(namedAutomationChat.threadId)).toMatchObject({
          title: "Pinned automation title",
          titleRenamed: true,
        });

        const indexes = yield* Effect.forEach([creator, peer], (client) =>
          Effect.gen(function* () {
            const queue = yield* Queue.unbounded<BotIndexEvent>();
            yield* client[rpc.subscribeIndex]({}).pipe(
              Stream.runForEach((item) => Queue.offer(queue, item)),
              Effect.forkScoped,
            );
            expect(yield* Queue.take(queue)).toMatchObject({ type: "snapshot" });
            return queue;
          }),
        );
        const readDelta = Effect.gen(function* () {
          const [first, second] = yield* Effect.forEach(indexes, Queue.take);
          expect(first).toMatchObject({ type: "delta", upserted: [{ id: botId }] });
          expect(second).toEqual(first);
        });

        yield* threads.dispatch(
          nativeMessage(native.threadId, "bot-native-title", {
            text: "Native request",
            titleSeed: "Native request",
          }),
        );
        yield* creator[rpc.sendChatMessage]({
          botId,
          chatId: direct.id,
          text: "Bot RPC request",
          clientRequestId: BotClientRequestId.make("direct-title"),
        });
        yield* readDelta;
        yield* threads.dispatch(
          nativeMessage(named.threadId, "bot-named-title", {
            text: "Must not replace Home",
            titleSeed: "Must not replace Home",
          }),
        );
        yield* bots.runAutomationNow({
          botId,
          automationId: automation.id,
          clientRequestId: BotClientRequestId.make("automation-title"),
        });
        yield* readDelta;
        for (const _chat of [native, direct, automationChat]) {
          expect(yield* worker.runOnce({ lane: "titles" })).toBe(true);
        }
        expect(yield* worker.runOnce({ lane: "titles" })).toBe(false);
        yield* TestClock.adjust("150 millis");
        yield* readDelta;
        expect((yield* peer[rpc.get]({ botId })).chats).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ id: native.id, title: "Generated: Native request" }),
            expect.objectContaining({ id: direct.id, title: "Generated: Bot RPC request" }),
            expect.objectContaining({ id: named.id, title: "Home" }),
            expect.objectContaining({
              id: automationChat.id,
              title: `Generated: ${definition.prompt}`,
            }),
          ]),
        );

        const priorRuns = yield* bots.listRuns({ botId });
        expect(priorRuns.items).toMatchObject([{ status: "running" }]);
        // Reconciliation would stop the active automation once its budget has expired.
        yield* TestClock.adjust(definition.bounds.maxElapsedMs);
        const priorDispatches = runtime.dispatches.length;
        yield* threads.dispatch({
          type: "thread.metadata.update",
          commandId: CommandId.make("regenerate-bot-job"),
          threadId: named.threadId,
          regenerateTitle: true,
        });
        expect(yield* worker.runOnce({ lane: "titles" })).toBe(true);
        yield* TestClock.adjust("150 millis");
        yield* readDelta;
        for (const client of [creator, peer]) {
          const detail = yield* client[rpc.get]({ botId });
          expect(detail.chats.find(({ id }) => id === named.id)?.title).toBe(regenerated);
        }
        expect(yield* bots.listRuns({ botId })).toEqual(priorRuns);
        expect(runtime.dispatches).toHaveLength(priorDispatches);
        const chatId = named.id;
        yield* EffectWorker.runDaemonWithOptions().pipe(Effect.forkScoped);
        expect((yield* bots.archiveChat({ botId, chatId })).title).toBe(regenerated);
        expect((yield* bots.restoreChat({ botId, chatId })).title).toBe(regenerated);
      }).pipe(Effect.provide(runtime.layer), Effect.scoped);
    }).pipe(Effect.provide(node)),
);

it.effect.each(["supplied", "omitted"] as const)(
  "protects a legacy Bot Home from manual and generated titles with %s outcome",
  (outcome) =>
    Effect.gen(function* () {
      const config = yield* makeConfig;
      yield* Effect.gen(function* () {
        const bots = yield* getBots;
        const identity = yield* ServerEnvironment.ServerEnvironmentIdentity;
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        const threads = yield* ThreadManagementService.ThreadManagementService;
        const eventSink = yield* EventSink.EventSinkV2;
        const allocator = yield* IdAllocator.IdAllocatorV2;
        const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
        const {
          bot,
          chats: [home],
        } = yield* bots.create(botInput(yield* identity.getEnvironmentId));
        const threadId = home!.threadId;
        const { thread } = yield* orchestrator.getThreadRecords(threadId, []);
        expect(thread).toMatchObject({ title: home!.title, titleRenamed: true });
        const requestId = CommandId.make("pre-upgrade-home-title-request");
        const now = yield* DateTime.now;
        yield* eventSink.write({
          events: [
            {
              type: "thread.metadata-updated",
              id: yield* allocator.allocate.event({ threadId }),
              threadId,
              occurredAt: now,
              payload: {
                ...thread,
                title: "New thread",
                titleRenamed: false,
                titleRegeneration: { requestId, startedAt: now },
              },
            },
          ],
        });

        for (const fields of [{ title: "Renamed Home" }, { regenerateTitle: true }]) {
          expect(
            yield* Effect.flip(
              threads.dispatch({
                type: "thread.metadata.update",
                commandId: CommandId.make(`home-title:${Object.keys(fields)[0]}`),
                threadId,
                ...fields,
              }),
            ),
          ).toMatchObject({ cause: { code: "forbidden", botId: bot.id } });
        }
        yield* threads.dispatch(
          nativeMessage(threadId, "legacy-home-first-message", {
            text: "Protect the Home title",
            titleSeed: "Protect the Home title",
          }),
        );
        expect(yield* worker.runOnce({ lane: "titles" })).toBe(false);
        expect(
          (yield* orchestrator.getThreadRecords(threadId, [])).thread.titleRegeneration,
        ).toMatchObject({
          requestId,
        });
        yield* threads.dispatch({
          type: "thread.title.regeneration.complete",
          commandId: CommandId.make(`${requestId}:title-complete`),
          threadId,
          requestId,
          title: "Generated from pre-upgrade request",
          ...(outcome === "supplied" ? { outcome: { status: "renamed" } } : {}),
        });
        expect((yield* orchestrator.getThreadRecords(threadId, [])).thread).toMatchObject({
          title: "New thread",
          titleRenamed: false,
          titleRegeneration: null,
          lastTitleRegeneration: { requestId, status: "unchanged" },
        });
        expect((yield* bots.get({ botId: bot.id })).chats[0]?.title).toBe(home!.title);
      }).pipe(Effect.provide(harness(config).layer), Effect.scoped);
    }).pipe(Effect.provide(node)),
);

it.effect("creates a Bot job chat with its custom model and clamped permission or no thread", () =>
  Effect.gen(function* () {
    const config = yield* makeConfig;
    yield* Effect.gen(function* () {
      const bots = yield* getBots;
      const identity = yield* ServerEnvironment.ServerEnvironmentIdentity;
      const projection = yield* ProjectionStore.ProjectionStoreV2;
      const { bot, chats } = yield* bots.create(botInput(yield* identity.getEnvironmentId));
      const before = yield* projection.countThreads();
      yield* expectCode(
        bots.createChat({
          botId: bot.id,
          title: "Unavailable model",
          modelSelection: { ...models[1], model: "not-in-catalog" },
          permissionCeiling: "full-access",
        }),
        "unavailable",
      );
      expect(yield* projection.countThreads()).toBe(before);
      expect((yield* bots.get({ botId: bot.id })).chats).toEqual(chats);
      const job = yield* bots.createChat({
        botId: bot.id,
        title: "Custom runtime",
        modelSelection: models[1],
        permissionCeiling: "full-access",
      });
      expect(job).toMatchObject({
        frozenModelSelection: models[1],
        permissionCeiling: "read-only",
      });
      expect(yield* projection.getThreadShell(job.threadId)).toMatchObject({
        modelSelection: BotBridge.toModelSelection(models[1]),
        runtimeMode: "approval-required",
        interactionMode: "plan",
      });
      expect(yield* projection.countThreads()).toBe(before + 1);
    }).pipe(Effect.provide(harness(config).layer));
  }).pipe(Effect.provide(node)),
);

it.effect("continues the scheduler tick when one due automation has lost its destination", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(Date.parse("2026-08-03T00:59:00Z"));
    const config = yield* makeConfig;
    const runtime = harness(config);
    yield* Effect.gen(function* () {
      const bots = yield* getBots;
      const identity = yield* ServerEnvironment.ServerEnvironmentIdentity;
      const sql = yield* SqlClient.SqlClient;
      const { bot } = yield* bots.create(botInput(yield* identity.getEnvironmentId));
      const broken = yield* bots.upsertAutomation({
        ...scheduled(bot.id),
        name: "Lost destination",
      });
      yield* TestClock.adjust("1 millis");
      const healthy = yield* bots.upsertAutomation(scheduled(bot.id));
      yield* sql`UPDATE y3_bot_automations SET destination = 'job_chat', job_chat_id = 'missing' WHERE id = ${broken.id}`;
      yield* TestClock.adjust("59999 millis");
      yield* runtime.tick;
      expect(
        (yield* bots.listRuns({ botId: bot.id })).items.map(({ automationId }) => automationId),
      ).toEqual([healthy.id]);
    }).pipe(Effect.provide(runtime.layer));
  }).pipe(Effect.provide(node)),
);

it.effect(
  "invalidates a native queued message across pause and resume without affecting a new send",
  () =>
    Effect.gen(function* () {
      const config = yield* makeConfig;
      const turns: McpToolkitSupport.ScriptedStartedTurn[] = [];
      const runtime = harness(config, { adapters: [scripted(0, config.baseDir, turns)] });
      yield* Effect.gen(function* () {
        const bots = yield* getBots;
        const identity = yield* ServerEnvironment.ServerEnvironmentIdentity;
        const threads = yield* ThreadManagementService.ThreadManagementService;
        const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        const {
          bot,
          chats: [home],
        } = yield* bots.create(botInput(yield* identity.getEnvironmentId));
        const threadId = home!.threadId;
        yield* threads.dispatch(nativeMessage(threadId, "before-pause-active"));
        yield* worker.drain();
        yield* threads.dispatch(nativeMessage(threadId, "before-pause-queued"));
        const started = turns[0]!;
        const queuedId = MessageId.make("before-pause-queued");
        const queued = (yield* orchestrator.getThreadRecords(threadId, ["runs"])).runs.find(
          (run) => run.userMessageId === queuedId,
        );
        expect(queued?.status).toBe("queued");
        yield* bots.pause({ botId: bot.id });
        yield* bots.resume({ botId: bot.id });
        yield* finishTurn(started, "Initial run finished");
        yield* waitFor(
          threadId,
          0,
          (event) =>
            event.type === "run.updated" &&
            event.payload.id === started.turn.runId &&
            event.payload.status === "completed",
        );
        yield* worker.drain();
        expect(
          (yield* orchestrator.getThreadRecords(threadId, ["runs"])).runs.find(
            ({ id }) => id === queued!.id,
          )?.status,
        ).toBe("cancelled");
        expect(turns.map(({ turn }) => turn.message.messageId)).not.toContain(queuedId);
        const fresh = yield* bots.createChat({ botId: bot.id, title: "After resuming" });
        yield* threads.dispatch(nativeMessage(fresh.threadId, "after-resume"));
        yield* worker.drain();
        expect(turns.map(({ turn }) => turn.message.messageId)).toContain(
          MessageId.make("after-resume"),
        );
      }).pipe(Effect.provide(runtime.layer));
    }).pipe(Effect.provide(node)),
);

it.effect(
  "rechecks Bot authorization at provider start even for a slash command without handoff context",
  () =>
    Effect.gen(function* () {
      const config = yield* makeConfig;
      const opening = yield* Deferred.make<void>();
      const release = yield* Deferred.make<void>();
      const turns: McpToolkitSupport.ScriptedStartedTurn[] = [];
      const base = scripted(0, config.baseDir, turns);
      let pauseAdmission = false;
      const runtime = harness(config, {
        adapters: [
          {
            ...base,
            botCapabilities: verifiedBotCapabilities.pipe(
              Effect.tap(() =>
                Effect.suspend(() => {
                  if (!pauseAdmission) return Effect.void;
                  pauseAdmission = false;
                  return Deferred.succeed(opening, undefined).pipe(
                    Effect.andThen(Deferred.await(release)),
                  );
                }),
              ),
            ),
          },
        ],
      });
      yield* Effect.gen(function* () {
        const bots = yield* getBots;
        const identity = yield* ServerEnvironment.ServerEnvironmentIdentity;
        const threads = yield* ThreadManagementService.ThreadManagementService;
        const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
        const {
          bot,
          chats: [home],
        } = yield* bots.create(botInput(yield* identity.getEnvironmentId));
        yield* threads.dispatch(nativeMessage(home!.threadId, "slash-awaiting-open", "/status"));
        pauseAdmission = true;
        const start = yield* worker.drain().pipe(Effect.forkScoped);
        yield* Deferred.await(opening);
        yield* bots.pause({ botId: bot.id });
        yield* bots.resume({ botId: bot.id });
        yield* Deferred.succeed(release, undefined);
        yield* Fiber.join(start);
        expect(turns).toEqual([]);
        yield* waitFor(
          home!.threadId,
          0,
          (event) => event.type === "run.updated" && event.payload.status === "failed",
        );
      }).pipe(Effect.provide(runtime.layer));
    }).pipe(Effect.provide(node)),
);

it.effect.each(["skip", "skip_notify"] as const)(
  "expires a scheduled run queued behind a native turn with %s",
  (offlinePolicy) =>
    Effect.gen(function* () {
      yield* TestClock.setTime(Date.parse("2026-08-03T00:59:00Z"));
      const config = yield* makeConfig;
      const turns: McpToolkitSupport.ScriptedStartedTurn[] = [];
      const runtime = harness(config, { adapters: [scripted(0, config.baseDir, turns)] });
      yield* Effect.gen(function* () {
        const bots = yield* getBots;
        const identity = yield* ServerEnvironment.ServerEnvironmentIdentity;
        const threads = yield* ThreadManagementService.ThreadManagementService;
        const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
        const {
          bot,
          chats: [home],
        } = yield* bots.create(botInput(yield* identity.getEnvironmentId));
        const threadId = home!.threadId;
        const automation = yield* bots.upsertAutomation({ ...scheduled(bot.id), offlinePolicy });
        yield* threads.dispatch(nativeMessage(threadId, "busy-before-slot"));
        yield* worker.drain();
        yield* TestClock.adjust("1 minute");
        yield* runtime.tick;
        const query = { botId: bot.id, automationId: automation.id };
        const occurrenceId = botOccurrenceId({
          kind: "scheduled",
          automationId: automation.id,
          slotUtcMs: Date.parse(automation.nextRunAt!),
        });
        const [queued] = (yield* bots.listRuns(query)).items;
        expect(queued).toMatchObject({ status: "queued", occurrenceId });
        yield* TestClock.adjust("61 seconds");
        yield* finishTurn(turns[0]!, "Chat is no longer busy");
        yield* waitFor(
          threadId,
          0,
          (event) => event.type === "run.updated" && event.payload.status === "completed",
        );
        yield* runtime.tick;
        yield* runtime.tick;
        expect(runtime.dispatches).toEqual([]);
        expect((yield* bots.listRuns(query)).items).toMatchObject([
          {
            id: queued!.id,
            status: "skipped",
            startedAt: null,
            resultSummary:
              offlinePolicy === "skip_notify"
                ? expect.stringContaining("start window elapsed")
                : null,
          },
        ]);
        expect(
          (yield* bots.listTasks(query)).items.filter(
            (task) => task.kind === "run" && task.run.id === queued!.id,
          ),
        ).toHaveLength(1);
      }).pipe(Effect.provide(runtime.layer));
    }).pipe(Effect.provide(node)),
);

it.effect("bounds the autonomous queue and stops only its own native run", () =>
  Effect.gen(function* () {
    const config = yield* makeConfig;
    const captured = yield* Ref.make<readonly CapturingCodex.CapturedTurn[]>([]);
    const hold = yield* Deferred.make<void>();
    const adapter = CapturingCodex.makeCapturingCodexAdapter(captured, {
      modelSelection: BotBridge.toModelSelection(models[0]),
      response: "Done",
      holdTurn: Deferred.await(hold),
    });
    const runtime = harness(config, {
      adapters: [{ ...adapter, botCapabilities: verifiedBotCapabilities }, adapters[1]!],
    });
    yield* Effect.gen(function* () {
      const bots = yield* getBots;
      const identity = yield* ServerEnvironment.ServerEnvironmentIdentity;
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
      const {
        bot,
        chats: [home],
      } = yield* bots.create(botInput(yield* identity.getEnvironmentId));
      const botId = bot.id;
      const chat = { botId, chatId: home!.id };
      const threadId = home!.threadId;
      const { id: automationId } = yield* bots.upsertAutomation(scheduled(botId));
      const trigger = (key: string) => ({
        botId,
        automationId,
        clientRequestId: BotClientRequestId.make(key),
      });
      const cursor = yield* orchestrator.getThreadEventSequence(threadId);
      const active = yield* bots.runAutomationNow(trigger("active"));
      yield* worker.drain();
      yield* waitFor(
        threadId,
        cursor,
        (event) => event.type === "provider-turn.updated" && event.payload.status === "running",
      );
      yield* expectCode(
        bots.generateAvatarFromChat(threadId, { prompt: "Automation cannot propose pixels" }),
        "forbidden",
      );
      const updated = yield* bots.update({
        botId,
        expectedUpdatedAt: bot.updatedAt,
        defaultModelSelection: models[1],
      });
      expect(updated.updatedAt).not.toBe(bot.updatedAt);
      expect(updated.authVersion).toBe(bot.authVersion);
      yield* expectCode(
        bots.update({
          botId,
          expectedUpdatedAt: bot.updatedAt,
          defaultModelSelection: models[0],
        }),
        "conflict",
      );
      expect((yield* bots.get({ botId })).bot.defaultModelSelection).toEqual(models[1]);
      expect((yield* bots.listRuns({ botId })).items[0]).toMatchObject({
        id: active.id,
        status: "running",
      });
      const queued = yield* bots.runAutomationNow(trigger("queued"));
      expect(queued.status).toBe("queued");
      const overflow = trigger("keep-me-for-retry");
      const rejected = yield* bots.runAutomationNow(overflow).pipe(Effect.flip);
      expect(rejected).toMatchObject({
        code: "queue_full",
        queue: { automationId, clientRequestId: overflow.clientRequestId, maxQueueDepth: 1 },
      });
      expect(runtime.dispatches).toHaveLength(1);
      const human = yield* bots.sendChatMessage({
        ...chat,
        text: "Unrelated human work",
        clientRequestId: BotClientRequestId.make("human"),
      });
      expect(human.status).toBe("queued");
      const stopped = yield* bots.stopRun({ botId, runId: active.id });
      expect(stopped.status).toBe("stopped");
      const nativeId = (yield* orchestrator.getThreadRecords(threadId, ["runs"])).runs.find(
        ({ userMessageId }) => userMessageId === active.messageId,
      )?.id;
      expect(nativeId).toBeDefined();
      yield* worker.drain();
      yield* waitFor(
        threadId,
        cursor,
        (event) =>
          event.type === "run.updated" &&
          event.payload.id === nativeId &&
          event.payload.status === "interrupted",
      );
      yield* worker.drain();
      const records = yield* orchestrator.getThreadRecords(threadId, ["runs"]);
      expect(records.runs.find(({ id }) => id === RunId.make(human.id))?.status).not.toMatch(
        /interrupted|cancelled|failed/,
      );
      expect(records.runs).toContainEqual(expect.objectContaining({ id: human.id }));
      expect(
        (yield* bots.listRuns({ botId })).items.find(({ id }) => id === queued.id)?.status,
      ).toBe("queued");
      yield* Deferred.succeed(hold, undefined);
    }).pipe(Effect.provide(runtime.layer));
  }).pipe(Effect.provide(node)),
);

it.live("defers a Home model change until its active turn and queued automation finish", () =>
  Effect.gen(function* () {
    const config = yield* makeConfig;
    const turns: McpToolkitSupport.ScriptedStartedTurn[] = [];
    const runtime = harness(config, {
      active: true,
      adapters: [scripted(0, config.baseDir, turns), scripted(1, config.baseDir, turns)],
    });
    yield* Effect.gen(function* () {
      const bots = yield* getBots;
      const threads = yield* ThreadManagementService.ThreadManagementService;
      const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
      const identity = yield* ServerEnvironment.ServerEnvironmentIdentity;
      const {
        bot,
        chats: [home],
      } = yield* bots.create(botInput(yield* identity.getEnvironmentId));
      const { id: botId } = bot;
      const { threadId } = home!;
      const { id: automationId } = yield* bots.upsertAutomation(scheduled(botId));
      const trigger = (key: string) => ({
        botId,
        automationId,
        clientRequestId: BotClientRequestId.make(key),
      });
      const { sequence } = yield* threads.dispatch(nativeMessage(threadId, "active-home"));
      yield* worker.drain();
      const queued = yield* bots.runAutomationNow(trigger("before-home-model-change"));
      expect(queued.status).toBe("queued");

      const updated = yield* bots.update({ botId, defaultModelSelection: models[1] });
      expect(updated.authVersion).toBe(bot.authVersion);
      expect((yield* bots.get({ botId })).chats[0]).toMatchObject({
        homeModelSyncPending: true,
        frozenModelSelection: models[0],
      });
      expect((yield* threads.getThreadShell(threadId))?.modelSelection).toEqual(
        BotBridge.toModelSelection(models[0]),
      );
      expect((yield* bots.listRuns({ botId })).items[0]).toMatchObject({
        id: queued.id,
        status: "queued",
        configSnapshot: queued.configSnapshot,
      });
      expect(turns.map(({ turn }) => turn.message.messageId)).toEqual(["active-home"]);

      yield* finishTurn(turns[0]!, "Home turn completed on the original model");
      yield* waitFor(
        threadId,
        sequence,
        (event) => event.type === "run.created" && event.payload.userMessageId === queued.messageId,
      );
      yield* worker.drain();
      yield* waitFor(
        threadId,
        sequence,
        (event) =>
          event.type === "run.updated" &&
          event.payload.userMessageId === queued.messageId &&
          event.payload.status !== "queued",
      );
      yield* worker.drain();
      expect(turns[1]?.turn).toMatchObject({
        message: { messageId: queued.messageId },
        modelSelection: BotBridge.toModelSelection(models[0]),
      });
      yield* finishTurn(turns[1]!, "Previously queued automation completed");
      yield* waitFor(threadId, sequence, (event) => event.type === "thread.provider-switched");
      const detail = yield* bots.get({ botId });
      expect(detail.chats[0]).not.toHaveProperty("homeModelSyncPending");
      expect(detail.chats[0]?.frozenModelSelection).toEqual(models[1]);
      expect(
        (yield* bots.listRuns({ botId })).items.find(({ id }) => id === queued.id),
      ).toMatchObject({
        status: "completed",
        configSnapshot: queued.configSnapshot,
      });

      yield* worker.drain();
      const next = yield* bots.runAutomationNow(trigger("after-home-model-change"));
      expect(next.configSnapshot.modelSelection).toEqual(models[1]);
      yield* worker.drain();
      expect(turns[2]?.turn).toMatchObject({
        message: { messageId: next.messageId },
        modelSelection: BotBridge.toModelSelection(models[1]),
      });
    }).pipe(Effect.provide(runtime.layer));
  }).pipe(Effect.provide(node)),
);

it.effect.each([true, false])(
  "recovers a pending Home model change after restart (startup tick: %s)",
  (startupTick) =>
    Effect.gen(function* () {
      const config = yield* makeConfig;
      const originalTurns: McpToolkitSupport.ScriptedStartedTurn[] = [];
      const original = harness(config, {
        adapters: [scripted(0, config.baseDir, originalTurns), adapters[1]!],
      });
      const { botId, threadId } = yield* Effect.gen(function* () {
        const bots = yield* getBots;
        const threads = yield* ThreadManagementService.ThreadManagementService;
        const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
        const identity = yield* ServerEnvironment.ServerEnvironmentIdentity;
        const {
          bot,
          chats: [home],
        } = yield* bots.create(botInput(yield* identity.getEnvironmentId));
        yield* threads.dispatch(nativeMessage(home!.threadId, "home-before-restart"));
        yield* worker.drain();
        yield* bots.update({ botId: bot.id, defaultModelSelection: models[1] });
        expect((yield* bots.get({ botId: bot.id })).chats[0]?.homeModelSyncPending).toBe(true);
        return { botId: bot.id, threadId: home!.threadId };
      }).pipe(Effect.provide(original.layer), Effect.scoped);
      const restartedTurns: McpToolkitSupport.ScriptedStartedTurn[] = [];
      const restarted = harness(config, {
        adapters: [adapters[0]!, scripted(1, config.baseDir, restartedTurns)],
      });
      yield* Effect.gen(function* () {
        const bots = yield* getBots;
        const threads = yield* ThreadManagementService.ThreadManagementService;
        const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
        const recovery = yield* ProviderRuntimeRecoveryService.ProviderRuntimeRecoveryService;
        expect((yield* bots.get({ botId })).chats[0]?.frozenModelSelection).toEqual(models[0]);
        yield* recovery.recover;
        if (startupTick) {
          yield* restarted.tick;
          expect((yield* bots.get({ botId })).chats[0]?.frozenModelSelection).toEqual(models[1]);
        }
        yield* threads.dispatch(nativeMessage(threadId, "home-after-restart"));
        expect((yield* bots.get({ botId })).chats[0]?.frozenModelSelection).toEqual(models[1]);
        yield* worker.drain();
        expect(restartedTurns.at(-1)?.turn).toMatchObject({
          message: { messageId: "home-after-restart" },
          modelSelection: BotBridge.toModelSelection(models[1]),
        });
      }).pipe(Effect.provide(restarted.layer), Effect.scoped);
    }).pipe(Effect.provide(node)),
);

it.effect("returns the committed Bot settings when the immediate Home model dispatch fails", () =>
  Effect.gen(function* () {
    const config = yield* makeConfig;
    let failDispatch = true;
    const runtime = harness(config, {
      beforeHomeModelDispatch: ({ commandId }) =>
        failDispatch
          ? Effect.fail(
              new Orchestrator.OrchestratorDispatchError({
                commandId,
                commandType: "thread.model-selection.set",
              }),
            )
          : Effect.void,
    });
    yield* Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(Y3BotsRpcGroup);
      const identity = yield* ServerEnvironment.ServerEnvironmentIdentity;
      const { bot } = yield* client[rpc.create](botInput(yield* identity.getEnvironmentId));
      const updated = yield* client[rpc.update]({
        botId: bot.id,
        expectedUpdatedAt: bot.updatedAt,
        defaultModelSelection: models[1],
      });
      expect(updated.defaultModelSelection).toEqual(models[1]);
      expect(updated.updatedAt).not.toBe(bot.updatedAt);
      const detail = yield* client[rpc.get]({ botId: bot.id });
      const { modelSync, ...updatedRecord } = updated;
      expect(modelSync).toEqual({ home: "failed", jobs: [] });
      expect(detail.bot).toEqual(updatedRecord);
      expect(detail.chats[0]).toMatchObject({
        frozenModelSelection: models[0],
        homeModelSyncPending: true,
      });
      failDispatch = false;
      yield* runtime.tick;
      expect((yield* client[rpc.get]({ botId: bot.id })).chats[0]).toMatchObject({
        frozenModelSelection: models[1],
      });
    }).pipe(Effect.provide(runtime.layer));
  }).pipe(Effect.provide(node)),
);

it.effect("rolls back the Home thread model when clearing pending Home sync fails", () =>
  Effect.gen(function* () {
    const config = yield* makeConfig;
    const runtime = harness(config);
    yield* Effect.gen(function* () {
      const bots = yield* getBots;
      const identity = yield* ServerEnvironment.ServerEnvironmentIdentity;
      const threads = yield* ThreadManagementService.ThreadManagementService;
      const sql = yield* SqlClient.SqlClient;
      const {
        bot,
        chats: [home],
      } = yield* bots.create(botInput(yield* identity.getEnvironmentId));
      const botId = bot.id;
      yield* sql`CREATE TEMP TRIGGER fail_clear_pending_home_sync BEFORE UPDATE ON y3_bot_chats
        WHEN OLD.kind = 'home' AND NEW.frozen_model_selection <> OLD.frozen_model_selection
        BEGIN SELECT RAISE(ABORT, 'Home sync write failed'); END`;
      const result = yield* bots.update({ botId, defaultModelSelection: models[1] });
      expect(result.modelSync).toEqual({ home: "failed", jobs: [] });
      const detail = yield* bots.get({ botId });
      expect(detail.bot.defaultModelSelection).toEqual(models[1]);
      expect(detail.chats[0]).toMatchObject({
        frozenModelSelection: models[0],
        homeModelSyncPending: true,
      });
      expect((yield* threads.getThreadShell(home!.threadId))?.modelSelection).toEqual(
        BotBridge.toModelSelection(models[0]),
      );
      yield* sql`DROP TRIGGER fail_clear_pending_home_sync`;
      yield* runtime.tick;
      const reconciled = (yield* bots.get({ botId })).chats[0];
      expect(reconciled?.frozenModelSelection).toEqual(models[1]);
      expect(reconciled).not.toHaveProperty("homeModelSyncPending");
      expect((yield* threads.getThreadShell(home!.threadId))?.modelSelection).toEqual(
        BotBridge.toModelSelection(models[1]),
      );
    }).pipe(Effect.provide(runtime.layer));
  }).pipe(Effect.provide(node)),
);

it.effect.each([true, false])(
  "settles a scheduled Home occurrence when its pending target is unavailable (frozen runnable: %s)",
  (frozenRunnable) =>
    Effect.gen(function* () {
      yield* TestClock.setTime(Date.parse("2026-08-03T00:59:55Z"));
      const config = yield* makeConfig;
      let deferModel = true;
      let targetAvailable = true;
      const turns: McpToolkitSupport.ScriptedStartedTurn[] = [];
      const runtime = harness(config, {
        adapters: [scripted(0, config.baseDir, turns), adapters[1]!],
        beforeHomeModelDispatch: (command) =>
          deferModel
            ? Effect.fail(new Orchestrator.OrchestratorProviderSelectionBusyError(command))
            : Effect.void,
        providerEnabled: (id) =>
          id === models[1].providerInstanceId ? targetAvailable : targetAvailable || frozenRunnable,
      });
      yield* Effect.gen(function* () {
        const bots = yield* getBots;
        const identity = yield* ServerEnvironment.ServerEnvironmentIdentity;
        const threads = yield* ThreadManagementService.ThreadManagementService;
        const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
        const {
          bot: { id: botId },
          chats: [home],
        } = yield* bots.create(botInput(yield* identity.getEnvironmentId));
        const automation = yield* bots.upsertAutomation(scheduled(botId));
        yield* bots.update({ botId, defaultModelSelection: models[1] });
        deferModel = false;
        targetAvailable = false;

        yield* TestClock.adjust("5 seconds");
        yield* runtime.tick;
        const { items } = yield* bots.listRuns({ botId });
        expect(items).toHaveLength(1);
        const [run] = items;
        expect(run).toMatchObject({
          automationId: automation.id,
          triggerKind: "scheduled",
          status: frozenRunnable ? "running" : "skipped",
          waitingReason: frozenRunnable ? null : "model_unavailable",
          configSnapshot: {
            modelSelection: models[0],
            scheduledFor: "2026-08-03T01:00:00.000Z",
          },
        });
        const detail = yield* bots.get({ botId });
        expect(detail.automations[0]?.nextRunAt).toBe("2026-08-04T01:00:00.000Z");
        expect(detail.chats[0]).toMatchObject({
          homeModelSyncPending: true,
          frozenModelSelection: models[0],
        });
        yield* runtime.tick;
        expect((yield* bots.listRuns({ botId })).items.map(({ id }) => id)).toEqual([run?.id]);
        expect((yield* threads.getThreadShell(home!.threadId))?.modelSelection).toEqual(
          BotBridge.toModelSelection(models[0]),
        );

        const send = bots.sendChatMessage({
          botId,
          chatId: home!.id,
          clientRequestId: BotClientRequestId.make("frozen-home-rpc"),
          text: "Use the previous model.",
        });
        const native = threads.dispatch(nativeMessage(home!.threadId, "frozen-home-native"));
        if (frozenRunnable) {
          yield* worker.drain();
          expect(turns[0]?.turn.modelSelection).toEqual(BotBridge.toModelSelection(models[0]));
          expect((yield* send).status).toBe("queued");
          yield* native;
        } else {
          expect(yield* Effect.flip(send)).toMatchObject({ code: "unavailable" });
          expect(yield* Effect.flip(native)).toMatchObject({
            _tag: "OrchestratorCommandRejectedError",
          });
          expect(runtime.dispatches).toEqual([]);
        }
      }).pipe(Effect.provide(runtime.layer));
    }).pipe(Effect.provide(node)),
);

it.effect("does not resync a legacy divergent Home model on a name-only edit", () =>
  Effect.gen(function* () {
    const config = yield* makeConfig;
    yield* Effect.gen(function* () {
      const bots = yield* getBots;
      const identity = yield* ServerEnvironment.ServerEnvironmentIdentity;
      const sql = yield* SqlClient.SqlClient;
      const {
        bot,
        chats: [home],
      } = yield* bots.create(botInput(yield* identity.getEnvironmentId));
      yield* sql`UPDATE y3_bot_bots SET default_model_selection = ${JSON.stringify(models[1])}
        WHERE id = ${bot.id}`;
      yield* bots.update({
        botId: bot.id,
        name: "Renamed Atlas",
        defaultModelSelection: models[1],
      });
      const detail = yield* bots.get({ botId: bot.id });
      expect(detail.bot).toMatchObject({ name: "Renamed Atlas", defaultModelSelection: models[1] });
      expect(detail.chats[0]).toMatchObject({
        id: home!.id,
        frozenModelSelection: models[0],
      });
      expect(detail.chats[0]).not.toHaveProperty("homeModelSyncPending");
    }).pipe(Effect.provide(harness(config).layer));
  }).pipe(Effect.provide(node)),
);

it.effect("includes all active runs in Bot detail even when more recent history fills a page", () =>
  Effect.gen(function* () {
    const config = yield* makeConfig;
    yield* Effect.gen(function* () {
      const bots = yield* getBots;
      const identity = yield* ServerEnvironment.ServerEnvironmentIdentity;
      const { bot } = yield* bots.create(botInput(yield* identity.getEnvironmentId));
      const botId = bot.id;
      const { id: automationId } = yield* bots.upsertAutomation(scheduled(botId));
      const started = yield* bots.runAutomationNow({
        botId,
        automationId,
        clientRequestId: BotClientRequestId.make("old-active"),
      });
      const store = yield* makeRunStore;
      const original = (yield* store.listRuns(botId)).find(({ id }) => id === started.id)!;
      const copyRun = (key: string, status: typeof original.status, updatedAt: string) =>
        store.insertRun({
          ...original,
          id: BotRunId.make(key),
          occurrenceId: BotOccurrenceId.make(key),
          commandId: CommandId.make(key),
          messageId: MessageId.make(key),
          status,
          createdAt: updatedAt,
          updatedAt,
        });
      yield* store.updateRun({ ...original, status: "running" });
      yield* copyRun("old-needs-you", "needs_you", original.updatedAt);
      for (let index = 0; index < 35; index++) {
        yield* copyRun(`queued-${index}`, "queued", "2030-01-01T00:00:00.000Z");
        yield* copyRun(`terminal-${index}`, "completed", "2031-01-01T00:00:00.000Z");
      }
      const { items } = yield* bots.get({ botId });
      const ids = items.flatMap((item) => (item.kind === "run" ? [item.run.id] : []));
      expect(ids.slice(0, 37)).toEqual(
        expect.arrayContaining([started.id, "old-needs-you", "queued-0"]),
      );
      expect(ids.slice(37)).toHaveLength(30);
      expect(ids.slice(37).every((id) => id.startsWith("terminal-"))).toBe(true);
    }).pipe(Effect.provide(harness(config).layer));
  }).pipe(Effect.provide(node)),
);

it.effect("paginates automation history without consuming slots for other runs", () =>
  Effect.gen(function* () {
    const config = yield* makeConfig;
    yield* Effect.gen(function* () {
      const bots = yield* getBots;
      const identity = yield* ServerEnvironment.ServerEnvironmentIdentity;
      const input = botInput(yield* identity.getEnvironmentId);
      const {
        bot,
        chats: [home],
      } = yield* bots.create(input);
      const botId = bot.id;
      const automation = yield* bots.upsertAutomation(scheduled(botId));
      const store = yield* makeRunStore;
      const at = "2026-08-03T01:00:00.000Z";
      const sources = [
        "manual",
        "automation",
        "coordinator",
        "automation",
        "coordinator",
        "automation",
        "automation",
        "coordinator",
      ] as const;
      const ids = sources.map((source, index) => BotRunId.make(`${source}-${index}`));
      for (const [index, source] of sources.entries()) {
        const id = ids[index]!;
        yield* store.insertRun({
          id,
          botId,
          chatId: home!.id,
          targetThreadId: home!.threadId,
          ...(source === "automation" ? { automationId: automation.id } : {}),
          source,
          triggerKind: "manual",
          occurrenceId: BotOccurrenceId.make(id),
          commandId: CommandId.make(id),
          messageId: MessageId.make(id),
          configSnapshot: {
            modelSelection: input.defaultModelSelection,
            permissionCeiling: input.permissionCeiling,
            toolAllowlist: { skills: [], mcpServers: [] },
            bounds: automation.bounds,
            timezone: automation.timezone,
            scheduledFor: null,
            prompt: automation.prompt,
            authVersion: bot.authVersion,
          },
          status: "completed",
          waitingReason: null,
          resultSummary: null,
          errorMessage: null,
          startedAt: at,
          finishedAt: at,
          createdAt: at,
          updatedAt: at,
          turnsUsed: 0,
        });
      }

      const query = { botId, scope: "automation", limit: 2 } as const;
      const first = yield* bots.listRuns(query);
      expect(first.items.map(({ id }) => id)).toEqual([ids[6], ids[5]]);
      expect(first.nextCursor).toBe(ids[5]);
      const second = yield* bots.listRuns({ ...query, cursor: first.nextCursor! });
      expect(second.items.map(({ id }) => id)).toEqual([ids[3], ids[1]]);
      expect(second.nextCursor).toBeNull();
      yield* expectCode(bots.listRuns({ ...query, cursor: ids[7]! }), "invalid_input");

      const unscoped = yield* bots.listRuns({ botId });
      expect(unscoped.items.map(({ id }) => id)).toEqual(ids.toReversed());
      expect(unscoped.nextCursor).toBeNull();
    }).pipe(Effect.provide(harness(config).layer));
  }).pipe(Effect.provide(node)),
);

it.effect.each(["pause", "disable", "revoke"] as const)(
  "invalidates queued authorization on %s without resurrecting it",
  (action) =>
    Effect.gen(function* () {
      yield* TestClock.setTime(Date.parse("2026-08-03T00:59:00Z"));
      const config = yield* makeConfig;
      const runtime = harness(config, { settings: { mcpServers: { notes: fixtureMcpHttp } } });
      yield* Effect.gen(function* () {
        const bots = yield* getBots;
        const identity = yield* ServerEnvironment.ServerEnvironmentIdentity;
        const { bot } = yield* bots.create({
          ...botInput(yield* identity.getEnvironmentId),
          enabledMcpServers: ["notes"],
        });
        const botId = bot.id;
        const { id: automationId } = yield* bots.upsertAutomation(scheduled(botId));
        const request = { botId, automationId };
        const trigger = (key: string) => ({
          ...request,
          clientRequestId: BotClientRequestId.make(key),
        });
        const active = yield* bots.runAutomationNow(trigger("active"));
        const queued = yield* bots.runAutomationNow(trigger("queued"));
        expect(queued.status).toBe("queued");
        if (action === "pause") yield* bots.pause({ botId });
        else if (action === "disable")
          yield* bots.setAutomationEnabled({ ...request, enabled: false });
        else yield* bots.update({ botId, enabledMcpServers: [] });
        expect((yield* bots.get({ botId })).bot.authVersion).toBe(bot.authVersion + 1);
        const history = (yield* bots.listRuns(request)).items;
        expect(history.find(({ id }) => id === queued.id)).toMatchObject({
          status: "skipped",
          waitingReason:
            action === "pause"
              ? "bot_paused"
              : action === "disable"
                ? "automation_paused"
                : "authorization_revoked",
        });
        expect(history.find(({ id }) => id === active.id)?.status).toBe("stopped");
        if (action !== "revoke") {
          yield* expectCode(bots.runAutomationNow(trigger("blocked")), "invalid_transition");
          expect((yield* bots.get({ botId })).automations[0]?.nextRunAt).toBeNull();
          yield* TestClock.adjust("49 hours");
          if (action === "pause") yield* bots.resume({ botId });
          else yield* bots.setAutomationEnabled({ ...request, enabled: true });
          expect((yield* bots.get({ botId })).automations[0]?.nextRunAt).toBe(
            "2026-08-06T01:00:00.000Z",
          );
        }
        yield* runtime.tick;
        expect(
          (yield* bots.listRuns(request)).items.map(({ id, status }) => ({ id, status })),
        ).toEqual(history.map(({ id, status }) => ({ id, status })));
        expect(runtime.dispatches).toHaveLength(1);
      }).pipe(Effect.provide(runtime.layer));
    }).pipe(Effect.provide(node)),
);

it.effect(
  "attributes a cross-provider Git worker before start, delivers once, and preserves its checkout and PR",
  () =>
    Effect.gen(function* () {
      const config = yield* makeConfig;
      const mainTurns: McpToolkitSupport.ScriptedStartedTurn[] = [];
      const childTurns: McpToolkitSupport.ScriptedStartedTurn[] = [];
      const interruptedTurns: ProviderTurnId[] = [];
      const transport = {
        type: "http",
        url: "https://notes.example.test/mcp",
        headers: [],
      } as const;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const interrupt = (
        turns: McpToolkitSupport.ScriptedStartedTurn[],
        providerTurnId: ProviderTurnId,
      ) =>
        Effect.gen(function* () {
          interruptedTurns.push(providerTurnId);
          const { turn, events } = turns.find(
            ({ turn }) => `provider-turn:${turn.attemptId}` === providerTurnId,
          )!;
          yield* Queue.offer(events, {
            type: "turn.terminal",
            driver: turn.providerThread.driver,
            providerThreadId: turn.providerThread.id,
            providerTurnId,
            runOrdinal: turn.runOrdinal,
            status: "interrupted",
            failure: null,
            threadDisposition: "reusable",
          });
        });
      const childAdapter = scripted(2, config.baseDir, childTurns, ({ providerTurnId }) =>
        interrupt(childTurns, providerTurnId),
      );
      const writer = {
        ...childAdapter,
        openSession: (input: Parameters<typeof childAdapter.openSession>[0]) =>
          childAdapter.openSession(input).pipe(
            Effect.map((session) => ({
              ...session,
              startTurn: (turn: McpToolkitSupport.ScriptedStartedTurn["turn"]) =>
                (turn.message.text.includes("Review this Git fixture")
                  ? fs
                      .writeFileString(
                        path.join(turn.runtimePolicy.cwd!, "worker-output.txt"),
                        "Written by the worker\n",
                      )
                      .pipe(Effect.orDie)
                  : Effect.void
                ).pipe(Effect.andThen(session.startTurn(turn))),
            })),
          ),
      };
      const runtime = harness(config, {
        active: true,
        settings: {
          defaultRuntimeMode: "auto",
          mcpServers: {
            shared: fixtureMcpStdio,
            "target-only": { enabled: true, transport },
          },
          projectSettingsOverrides: {
            [ProjectId.make("bot-git-project")]: {
              defaultRuntimeMode: "auto-accept-edits",
            },
          },
        },
        adapters: [
          scripted(0, config.baseDir, mainTurns, ({ providerTurnId }) =>
            interrupt(mainTurns, providerTurnId),
          ),
          writer,
        ],
      });
      yield* Effect.gen(function* () {
        const identity = yield* ServerEnvironment.ServerEnvironmentIdentity;
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        const tracker = yield* WorktreeSetupTracker.WorktreeSetupTracker;
        const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
        const bots = yield* getBots;
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const client = yield* RpcTest.makeClient(Y3BotsRpcGroup);
        const project = yield* initGitProject();
        const target = yield* initGitProject("bot-worker-target");
        const {
          bot,
          chats: [home],
        } = yield* bots.create({
          ...botInput(yield* identity.getEnvironmentId),
          permissionCeiling: "auto",
          enabledMcpServers: ["shared"],
          authorizedProjectIds: [project.id, target.id],
        });
        const botId = bot.id;
        const delegate = (chatId: BotChatId, request: string, projectId?: ProjectId) =>
          client[rpc.delegateWorker]({
            botId,
            chatId,
            clientRequestId: BotClientRequestId.make(request),
            ...(projectId === undefined ? {} : { projectId }),
            title: "Review in a checkout",
            prompt: "Review this Git fixture",
            modelSelection: models[2],
            permissionCeiling: "auto-accept-edits",
          });
        yield* expectCode(delegate(home!.id, "not-a-repo"), "invalid_transition");
        expect((yield* bots.get({ botId })).workers).toEqual([]);
        const job = yield* bots.createChat({ botId, title: "Git job", projectId: project.id });
        const chat = { botId, chatId: job.id };
        const sendParent = (key: string) =>
          bots.sendChatMessage({
            ...chat,
            text: "Coordinate a review",
            clientRequestId: BotClientRequestId.make(key),
          });
        const originCursor = yield* orchestrator.getThreadEventSequence(job.threadId);
        const threads = yield* ThreadManagementService.ThreadManagementService;
        const attachment = {
          type: "file",
          id: "bot-review-input",
          name: "review.txt",
          mimeType: "text/plain",
          sizeBytes: 3,
        } as const;
        yield* fs.writeFileString(path.join(config.attachmentsDir, `${attachment.id}.txt`), "abc");
        yield* threads.dispatch(
          ThreadManagementService.withCreationProvenance(
            {
              type: "message.dispatch",
              threadId: job.threadId,
              commandId: CommandId.make("native-bot-chat"),
              messageId: MessageId.make("native-bot-chat"),
              text: "Coordinate a review",
              attachments: [attachment],
              dispatchMode: { type: "queue_after_active" },
              createdBy: "user",
              creationSource: "web",
            },
            { createdBy: "user", creationSource: "web" },
          ),
        );
        yield* worker.drain();
        yield* waitFor(
          job.threadId,
          originCursor,
          (event) => event.type === "provider-turn.updated" && event.payload.status === "running",
        );
        const [parent] = mainTurns;
        expect(parent?.turn.message.attachments).toEqual([attachment]);
        expect(parent?.turn.modelSelection).toEqual(BotBridge.toModelSelection(models[0]));
        yield* TestClock.adjust("1 millis");
        yield* emitAnswer(parent!, "Review underway");
        yield* waitFor(
          job.threadId,
          originCursor,
          (event) => event.type === "message.updated" && event.payload.text === "Review underway",
        );
        yield* expectCode(delegate(job.id, "wrong-project", target.id), "forbidden");
        const started = yield* delegate(job.id, "first-worker");
        const threadId = started.workerThreadId!;
        yield* expectCode(
          bots.generateAvatarFromChat(threadId, { prompt: "Worker cannot propose pixels" }),
          "forbidden",
        );
        expect(started).toMatchObject({
          botId,
          chatId: job.id,
          originThreadId: job.threadId,
          providerInstanceId: models[2].providerInstanceId,
          permissionCeiling: "auto-accept-edits",
        });
        expect(childTurns).toHaveLength(0);
        expect((yield* bots.listTasks(chat)).items).toContainEqual(
          expect.objectContaining({
            kind: "worker",
            worker: expect.objectContaining({ id: started.id, chatId: job.id }),
          }),
        );
        yield* tracker.awaitWorkspaceRelease(threadId);
        yield* runtime.tick;
        const worktree = (yield* bots.get({ botId })).workers.find(
          ({ id }) => id === started.id,
        )?.worktreePath;
        if (!worktree) {
          const records = yield* orchestrator.getThreadRecords(threadId, ["runs", "turnItems"]);
          expect(
            records.turnItems.map(({ type, title, ...item }) => ({
              type,
              title,
              output: "output" in item ? item.output : undefined,
            })),
          ).toEqual([]);
        }
        expect(worktree).toBeTruthy();
        expect(worktree).not.toBe(project.workspaceRoot);
        expect(worktree).not.toBe(target.workspaceRoot);
        const sql = yield* SqlClient.SqlClient;
        expect(
          yield* sql`SELECT project_id AS projectId, worktree_path AS path FROM y3_bot_owned_worktrees WHERE thread_id = ${threadId}`,
        ).toEqual([{ projectId: project.id, path: worktree }]);
        expect(yield* fs.readFileString(path.join(worktree!, "README.md"))).toBe(
          "Initial Git fixture\n",
        );
        yield* worker.drain();
        const startedRecords = yield* orchestrator.getThreadRecords(threadId, [
          "runs",
          "turnItems",
        ]);
        expect(startedRecords.turnItems.filter(({ type }) => type === "error")).toEqual([]);
        yield* waitFor(
          threadId,
          0,
          (event) => event.type === "provider-turn.updated" && event.payload.status === "running",
        );
        expect(yield* fs.readFileString(path.join(worktree!, "worker-output.txt"))).toBe(
          "Written by the worker\n",
        );
        const git = yield* GitVcsDriver.GitVcsDriver;
        for (const { workspaceRoot } of [project, target]) {
          expect(yield* fs.exists(path.join(workspaceRoot, "worker-output.txt"))).toBe(false);
          expect(
            (yield* git.execute({
              operation: "test.clean-checkout",
              cwd: workspaceRoot,
              args: ["status", "--porcelain"],
            })).stdout,
          ).toBe("");
        }
        const workerStore = yield* makeWorkerStore;
        expect((yield* workerStore.find(botId, started.id))?.toolAllowlist).toEqual({
          skills: [],
          mcpServers: ["shared"],
        });
        const bridge = yield* BotBridge.BotExecutionBridge;
        const workerTools = yield* bridge.tools(threadId, "auto-accept-edits");
        expect(workerTools?.tools.mcpServers).toEqual(["shared"]);
        const workerProcess = yield* callFixtureBotStdio(threadId, "shared", "target-only");
        const parentProcess = yield* callFixtureBotStdio(job.threadId, "shared", "target-only");
        expect(workerProcess.pid).not.toBe(parentProcess.pid);
        const reserved = yield* workerStore.find(botId, started.id);
        const parentRun = ThreadManagementService.latestActiveRun(
          yield* orchestrator.getThreadRecords(job.threadId, ["runs"]),
        );
        if (reserved?.commandId == null || parentRun === undefined)
          throw new Error("Expected a Worker reservation and its active parent");
        const retry = bridge.reserveWorker({
          threadId: job.threadId,
          parentRun,
          projectId: project.id,
          clientRequestId: "first-worker",
          commandId: reserved.commandId,
          title: reserved.title,
          modelSelection: BotBridge.toModelSelection(models[2]),
          runtimeMode: "auto",
          parentRuntimeMode: "auto",
        });
        const settings = yield* ServerSettings.ServerSettingsService;
        const sharedName = McpServerName.make("shared");
        yield* settings.updateProjectMcpServer(project.id, sharedName, {
          enabled: false,
          transport,
        });
        expect((yield* retry)?.row.toolAllowlist.mcpServers).toEqual([]);
        expect((yield* workerStore.find(botId, started.id))?.toolAllowlist.mcpServers).toEqual([]);
        yield* settings.updateProjectMcpServer(project.id, sharedName, null);
        expect((yield* retry)?.row.toolAllowlist.mcpServers).toEqual([]);
        expect((yield* bridge.tools(threadId, "auto-accept-edits"))?.tools.mcpServers).toEqual([]);
        const [child] = childTurns;
        expect(child?.turn).toMatchObject({
          threadId,
          modelSelection: BotBridge.toModelSelection(models[2]),
          runtimePolicy: { cwd: worktree, runtimeMode: "auto-accept-edits" },
        });
        const approval = yield* emitRequest(
          child!,
          "command",
          child!.turn.providerThread.providerSessionId!,
        );
        yield* waitFor(
          threadId,
          0,
          (event) => event.type === "runtime-request.updated" && event.payload.id === approval,
        );
        yield* runtime.tick;
        expect((yield* bots.listTasks({ ...chat, filter: "needs_you" })).items).toContainEqual(
          expect.objectContaining({
            kind: "runtime_request",
            request: expect.objectContaining({
              id: approval,
              threadId,
              chatId: job.id,
              waitingReason: "approval",
            }),
          }),
        );
        expect((yield* bots.list()).bots[0]).toMatchObject({ unreadCount: 1, needsYouCount: 1 });
        yield* bots.markChatRead({ ...chat, readThrough: DateTime.formatIso(yield* DateTime.now) });
        expect((yield* bots.list()).bots[0]).toMatchObject({ unreadCount: 0, needsYouCount: 1 });
        yield* finishTurn(parent!, "Parent yielded to worker");
        yield* waitFor(
          job.threadId,
          originCursor,
          (event) =>
            event.type === "run.updated" &&
            event.payload.id === parent!.turn.runId &&
            event.payload.status === "completed",
        );
        const pending = (yield* orchestrator.getThreadRecords(threadId, [
          "runtimeRequests",
        ])).runtimeRequests.find(({ id }) => id === approval)!;
        yield* Queue.offer(child!.events, {
          type: "runtime_request.updated",
          driver: child!.turn.providerThread.driver,
          runtimeRequest: { ...pending, status: "resolved", resolvedAt: yield* DateTime.now },
        });
        yield* waitFor(
          threadId,
          0,
          (event) =>
            event.type === "runtime-request.updated" &&
            event.payload.id === approval &&
            event.payload.status === "resolved",
        );
        yield* emitAnswer(child!, "Worker review complete");
        yield* finishTurn(child!, "Worker review complete");
        yield* waitFor(
          threadId,
          0,
          (event) => event.type === "run.updated" && event.payload.status === "completed",
        );
        yield* worker.drain();
        yield* waitFor(
          job.threadId,
          originCursor,
          (event) =>
            event.type === "message.updated" &&
            event.payload.delegatedCompletion?.taskIds.includes(started.taskId!) === true,
        );
        yield* worker.drain();
        const wake = mainTurns.find(({ turn }) =>
          turn.message.text.includes("Worker review complete"),
        );
        expect(wake).toBeDefined();
        yield* finishTurn(wake!, "Received the report");
        yield* waitFor(
          job.threadId,
          originCursor,
          (event) =>
            event.type === "run.updated" &&
            event.payload.id === wake!.turn.runId &&
            event.payload.status === "completed",
        );
        yield* worker.drain();
        yield* waitFor(
          job.threadId,
          originCursor,
          (event) =>
            event.type === "subagent.updated" &&
            event.payload.id === started.taskId &&
            event.payload.completionDelivery?.state === "delivered",
        );
        yield* runtime.tick;
        const reported = (yield* bots.get({ botId })).workers.find(({ id }) => id === started.id);
        expect(reported?.status).toBe("completed");
        expect(reported?.reportedBackAt).toBeTruthy();
        yield* TestClock.adjust("1 second");
        yield* runtime.tick;
        expect(
          (yield* bots.get({ botId })).workers.find(({ id }) => id === started.id)?.reportedBackAt,
        ).toBe(reported?.reportedBackAt);
        expect(
          (yield* orchestrator.getThreadRecords(job.threadId, ["messages"])).messages.filter(
            (message) => message.delegatedCompletion?.taskIds.includes(started.taskId!) === true,
          ),
        ).toHaveLength(1);

        const takeoverCursor = yield* orchestrator.getThreadEventSequence(threadId);
        yield* threads.dispatch(
          ThreadManagementService.withCreationProvenance(
            {
              type: "message.dispatch",
              threadId,
              commandId: CommandId.make("owner-takeover"),
              messageId: MessageId.make("owner-takeover"),
              text: "I'll take over this checkout",
              attachments: [],
              dispatchMode: { type: "queue_after_active" },
              createdBy: "user",
              creationSource: "web",
            },
            { createdBy: "user", creationSource: "web" },
          ),
        );
        yield* worker.drain();
        const takeover = childTurns.find(
          ({ turn }) => turn.message.messageId === MessageId.make("owner-takeover"),
        );
        expect(takeover?.turn).toMatchObject({
          modelSelection: { instanceId: models[2].providerInstanceId, model: models[2].model },
          runtimePolicy: { runtimeMode: "auto-accept-edits", cwd: worktree },
        });
        const followup = (yield* bots.listRuns({ botId, scope: "worker_followup" })).items.find(
          ({ workerId }) => workerId === started.id,
        );
        expect(followup).toMatchObject({
          status: "running",
          workerId: started.id,
          triggerKind: "manual",
          targetThreadId: threadId,
        });
        expect(followup?.automationId).toBeUndefined();
        expect(
          (yield* bots.get({ botId })).workers.find(({ id }) => id === started.id),
        ).toMatchObject({
          latestFollowupRunId: followup?.id,
          status: "running",
          summary: null,
          reportedBackAt: null,
        });
        const followupApproval = yield* emitRequest(
          takeover!,
          "command",
          takeover!.turn.providerThread.providerSessionId!,
        );
        yield* waitFor(
          threadId,
          takeoverCursor,
          (event) =>
            event.type === "runtime-request.updated" && event.payload.id === followupApproval,
        );
        yield* runtime.tick;
        expect((yield* bots.list()).bots[0]).toMatchObject({
          needsYouCount: 1,
          runState: "needs_you",
        });
        const needsYou = (yield* bots.listTasks({ botId, filter: "needs_you" })).items;
        expect(needsYou.map(({ kind }) => kind).sort()).toEqual(["runtime_request", "worker"]);
        const followupQuestion = yield* emitRequest(
          takeover!,
          "user_input",
          takeover!.turn.providerThread.providerSessionId!,
        );
        yield* waitFor(
          threadId,
          takeoverCursor,
          (event) =>
            event.type === "runtime-request.updated" && event.payload.id === followupQuestion,
        );
        const { runtimeRequests } = yield* orchestrator.getThreadRecords(threadId, [
          "runtimeRequests",
        ]);
        const request = runtimeRequests.find(({ id }) => id === followupApproval)!;
        yield* Queue.offer(takeover!.events, {
          type: "runtime_request.updated",
          driver: takeover!.turn.providerThread.driver,
          runtimeRequest: {
            ...request,
            decision: "decline",
            status: "resolved",
            resolvedAt: yield* DateTime.now,
          },
        });
        yield* waitFor(
          threadId,
          takeoverCursor,
          (event) =>
            event.type === "runtime-request.updated" &&
            event.payload.id === followupApproval &&
            event.payload.status === "resolved",
        );
        yield* runtime.tick;
        expect(
          (yield* bots.get({ botId })).workers.find(({ id }) => id === started.id),
        ).toMatchObject({ status: "needs_you", waitingReason: "question" });
        expect((yield* bots.list()).bots[0]?.needsYouCount).toBe(1);
        yield* Queue.offer(takeover!.events, {
          type: "runtime_request.updated",
          driver: takeover!.turn.providerThread.driver,
          runtimeRequest: {
            ...runtimeRequests.find(({ id }) => id === followupQuestion)!,
            status: "resolved",
            resolvedAt: yield* DateTime.now,
          },
        });
        yield* waitFor(
          threadId,
          takeoverCursor,
          (event) =>
            event.type === "runtime-request.updated" &&
            event.payload.id === followupQuestion &&
            event.payload.status === "resolved",
        );
        yield* runtime.tick;
        expect(
          (yield* bots.get({ botId })).workers.find(({ id }) => id === started.id),
        ).toMatchObject({ status: "running", waitingReason: null });
        expect((yield* bots.list()).bots[0]?.needsYouCount).toBe(0);
        yield* emitAnswer(takeover!, "Owner follow-up done");
        yield* finishTurn(takeover!, "Owner follow-up done");
        yield* waitFor(
          threadId,
          takeoverCursor,
          (event) => event.type === "run.updated" && event.payload.status === "completed",
        );
        yield* runtime.tick;
        const followedUp = (yield* bots.get({ botId })).workers.find(({ id }) => id === started.id);
        expect(followedUp).toMatchObject({
          status: "completed",
          latestFollowupRunId: followup?.id,
          summary: "Owner follow-up done",
        });
        expect(followedUp?.reportedBackAt).toBeTruthy();
        expect(followedUp?.reportedBackAt).not.toBe(reported?.reportedBackAt);
        expect((yield* bots.list()).bots[0]).toMatchObject({
          latestMessagePreview: "Owner follow-up done",
          latestActivityAt: followedUp?.reportedBackAt,
        });
        yield* runtime.tick;
        expect((yield* bots.get({ botId })).workers.find(({ id }) => id === started.id)).toEqual(
          followedUp,
        );
        expect(
          (yield* orchestrator.getThreadRecords(job.threadId, ["messages"])).messages.filter(
            ({ delegatedCompletion }) =>
              delegatedCompletion?.taskIds.includes(started.taskId!) === true,
          ),
        ).toHaveLength(1);

        yield* worker.drain();
        yield* threads.dispatch(nativeMessage(threadId, "owner-before-pause"));
        yield* worker.drain();
        const revoking = childTurns.find(
          ({ turn }) => turn.message.messageId === "owner-before-pause",
        )!;
        const revokeRequest = yield* emitRequest(
          revoking,
          "command",
          revoking.turn.providerThread.providerSessionId!,
        );
        yield* waitFor(
          threadId,
          takeoverCursor,
          (event) => event.type === "runtime-request.updated" && event.payload.id === revokeRequest,
        );
        yield* threads.dispatch(nativeMessage(threadId, "owner-queued-before-pause"));
        const staleApproval = ThreadManagementService.withCreationProvenance(
          {
            type: "runtime-request.respond",
            commandId: CommandId.make("old-worker-approval"),
            threadId,
            requestId: revokeRequest,
            decision: "accept",
          },
          { createdBy: "user", creationSource: "web" },
        );
        yield* bots.pause({ botId });
        yield* expectCode(bridge.beforeDispatch(staleApproval), "invalid_transition");
        yield* expectCode(
          bridge.beforeDispatch(nativeMessage(threadId, "dispatch-while-paused")),
          "invalid_transition",
        );
        expect((yield* bots.list()).bots[0]?.needsYouCount).toBe(0);
        yield* worker.drain();
        yield* waitFor(
          threadId,
          takeoverCursor,
          (event) =>
            event.type === "run.updated" &&
            event.payload.id === revoking.turn.runId &&
            event.payload.status === "interrupted",
        );
        yield* runtime.tick;
        expect(
          (yield* bots.listRuns({ botId, scope: "worker_followup" })).items
            .filter(({ workerId }) => workerId === started.id)
            .map(({ status }) => status),
        ).toEqual(["stopped", "stopped", "completed"]);
        yield* bots.update({
          botId,
          permissionCeiling: "approval-required",
          enabledMcpServers: ["target-only"],
        });
        const resumedBot = yield* bots.resume({ botId });
        yield* expectCode(bridge.beforeDispatch(staleApproval), "forbidden");
        yield* TestClock.adjust("1 millis");
        yield* threads.dispatch(nativeMessage(threadId, "new-owner-after-resume"));
        yield* worker.drain();
        const resumed = childTurns.find(
          ({ turn }) => turn.message.messageId === "new-owner-after-resume",
        )!;
        expect(resumed.turn.runtimePolicy.runtimeMode).toBe("approval-required");
        expect((yield* bridge.tools(threadId, "auto-accept-edits"))?.tools.mcpServers).toEqual([]);
        expect(
          (yield* bots.listRuns({ botId, scope: "worker_followup", limit: 1 })).items[0]
            ?.configSnapshot,
        ).toMatchObject({
          authVersion: resumedBot.authVersion,
          permissionCeiling: "approval-required",
          toolAllowlist: { skills: [], mcpServers: [] },
        });
        expect((yield* workerStore.find(botId, started.id))?.authVersion).toBe(bot.authVersion);
        yield* expectCode(bridge.beforeDispatch(staleApproval), "forbidden");
        expect(childTurns.map(({ turn }) => turn.message.messageId)).not.toContain(
          "owner-queued-before-pause",
        );
        yield* finishTurn(resumed, "Fresh result after resume");
        yield* waitFor(
          threadId,
          takeoverCursor,
          (event) =>
            event.type === "run.updated" &&
            event.payload.id === resumed.turn.runId &&
            event.payload.status === "completed",
        );
        yield* runtime.tick;
        const resumedWorker = (yield* bots.get({ botId })).workers.find(
          ({ id }) => id === started.id,
        );
        expect(resumedWorker).toMatchObject({
          status: "completed",
          summary: "Fresh result after resume",
        });
        expect(resumedWorker?.reportedBackAt).not.toBe(followedUp?.reportedBackAt);
        expect((yield* bots.list()).bots[0]).toMatchObject({
          latestMessagePreview: "Fresh result after resume",
          latestActivityAt: resumedWorker?.reportedBackAt,
        });
        yield* bots.update({ botId, permissionCeiling: "auto" });

        const secondParent = yield* sendParent("parent-again");
        yield* worker.drain();
        const secondParentRun = (yield* orchestrator.getThreadRecords(job.threadId, [
          "runs",
        ])).runs.find(({ id }) => id === RunId.make(secondParent.id));
        expect(secondParentRun?.status).toBe("running");
        const stopped = yield* delegate(job.id, "second-worker");
        const stoppedThread = stopped.workerThreadId!;
        yield* tracker.awaitWorkspaceRelease(stoppedThread);
        yield* worker.drain();
        yield* waitFor(
          stoppedThread,
          0,
          (event) => event.type === "provider-turn.updated" && event.payload.status === "running",
        );
        const second = childTurns.find(({ turn }) => turn.threadId === stoppedThread)!;
        const question = yield* emitRequest(
          second,
          "user_input",
          second.turn.providerThread.providerSessionId!,
        );
        yield* waitFor(
          stoppedThread,
          0,
          (event) => event.type === "runtime-request.updated" && event.payload.id === question,
        );
        expect((yield* bots.listTasks({ ...chat, filter: "needs_you" })).items).toContainEqual(
          expect.objectContaining({
            kind: "runtime_request",
            request: expect.objectContaining({ id: question, waitingReason: "question" }),
          }),
        );
        expect(yield* client[rpc.stopWorker]({ botId, workerId: stopped.id })).toMatchObject({
          status: "stopped",
          permissionCeiling: "auto-accept-edits",
        });
        yield* worker.drain();
        expect(interruptedTurns).toEqual([
          ProviderTurnId.make(`provider-turn:${revoking.turn.attemptId}`),
          ProviderTurnId.make(`provider-turn:${second.turn.attemptId}`),
        ]);
        const prUrl = "https://github.com/example/fixture/pull/7";
        yield* orchestrator.dispatch({
          type: "thread.pull-request.link",
          commandId: CommandId.make("link-worker-pr"),
          threadId,
          host: "github.com",
          repository: "example/fixture",
          number: 7,
          url: prUrl,
          source: "manual",
        });
        const beforeDelete = yield* orchestrator.getThreadEventSequence(job.threadId);
        const deletion = yield* client[rpc.delete]({ botId, confirmName: bot.name }).pipe(
          Effect.forkScoped,
        );
        yield* waitFor(
          job.threadId,
          beforeDelete,
          (event) =>
            event.type === "turn-item.updated" && event.payload.type === "run_interrupt_request",
        );
        yield* worker.drain();
        const { report } = yield* Fiber.join(deletion);
        expect(report).toMatchObject({
          botId,
          status: "completed",
          preservedWorktrees: expect.arrayContaining([
            expect.objectContaining({ path: worktree, prUrl }),
          ]),
        });
        expect(yield* client[rpc.getDeletionReport]({ jobId: report!.jobId })).toEqual(report);
        expect((yield* client[rpc.listDeletionReports]({ botId }))[0]).toEqual(report);
        expect(interruptedTurns).toContain(
          ProviderTurnId.make(
            `provider-turn:${
              mainTurns.find(
                ({ turn }) => turn.message.messageId === secondParentRun?.userMessageId,
              )!.turn.attemptId
            }`,
          ),
        );
        expect(yield* orchestrator.getThreadShell(job.threadId)).toBeNull();
        expect(yield* orchestrator.getThreadShell(threadId)).toBeNull();
        expect(yield* fs.exists(worktree!)).toBe(true);
        expect(yield* fs.exists(path.join(worktree!, "worker-output.txt"))).toBe(true);
        expect(yield* fs.exists(path.join(target.workspaceRoot, ".git"))).toBe(true);
        const revoked = yield* Effect.flip(
          bridge.beforeDispatch(nativeMessage(threadId, "deleted-worker")),
        );
        expect(revoked).toMatchObject({ code: "deleted", botId });
      }).pipe(Effect.provide(runtime.layer));
    }).pipe(Effect.provide(node)),
);

it.effect(
  "attributes workers from autonomous wakes and never interrupts an active owner takeover on stop",
  () =>
    Effect.gen(function* () {
      const config = yield* makeConfig;
      const main: McpToolkitSupport.ScriptedStartedTurn[] = [];
      const children: McpToolkitSupport.ScriptedStartedTurn[] = [];
      const interrupts: ProviderTurnId[] = [];
      const interrupt = (
        turns: McpToolkitSupport.ScriptedStartedTurn[],
        providerTurnId: ProviderTurnId,
      ) => {
        const { turn, events } = turns.find(
          ({ turn }) => `provider-turn:${turn.attemptId}` === providerTurnId,
        )!;
        return Queue.offer(events, {
          type: "turn.terminal",
          status: "interrupted",
          driver: turn.providerThread.driver,
          providerThreadId: turn.providerThread.id,
          providerTurnId,
          runOrdinal: turn.runOrdinal,
          failure: null,
          threadDisposition: "reusable",
        }).pipe(Effect.asVoid);
      };
      const runtime = harness(config, {
        active: true,
        adapters: [
          scripted(0, config.baseDir, main, ({ providerTurnId }) =>
            interrupt(main, providerTurnId),
          ),
          scripted(2, config.baseDir, children, ({ providerTurnId }) =>
            Effect.sync(() => interrupts.push(providerTurnId)).pipe(
              Effect.andThen(interrupt(children, providerTurnId)),
            ),
          ),
        ],
      });
      const persisted = yield* Effect.gen(function* () {
        const bots = yield* getBots;
        const identity = yield* ServerEnvironment.ServerEnvironmentIdentity;
        const tracker = yield* WorktreeSetupTracker.WorktreeSetupTracker;
        const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
        const threads = yield* ThreadManagementService.ThreadManagementService;
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        const project = yield* initGitProject();
        const { bot } = yield* bots.create({
          ...botInput(yield* identity.getEnvironmentId),
          workspaceMode: "project",
          projectId: project.id,
          permissionCeiling: "approval-required",
        });
        const botId = bot.id;
        const job = yield* bots.createChat({
          botId,
          projectId: project.id,
          title: "Git automation",
        });
        const chatId = job.id;
        const origin = job.threadId;
        const workerStore = yield* makeWorkerStore;
        const client = yield* RpcTest.makeClient(Y3BotsRpcGroup);
        const delegate = (id: string) =>
          client[rpc.delegateWorker]({
            botId,
            chatId,
            clientRequestId: BotClientRequestId.make(id),
            title: id,
            prompt: id,
            modelSelection: models[2],
          });
        const automation = yield* bots.upsertAutomation({
          ...scheduled(botId),
          destination: { type: "job_chat", jobChatId: chatId, projectId: project.id },
          bounds: {
            maxTurns: 4,
            maxElapsedMs: 60_000,
            maxConcurrentWorkers: 1,
            maxQueueDepth: 2,
          },
        });
        const run = yield* bots.runAutomationNow({
          botId,
          automationId: automation.id,
          clientRequestId: BotClientRequestId.make("autonomous-root"),
        });
        yield* worker.drain();
        const first = yield* delegate("first-delegation");
        expect((yield* workerStore.find(botId, first.id))?.autonomousRunId).toBe(run.id);
        yield* tracker.awaitWorkspaceRelease(first.workerThreadId!);
        yield* worker.drain();
        const parent = main[0]!;
        yield* finishTurn(parent, "Waiting for the first worker");
        yield* waitFor(
          origin,
          0,
          (event) =>
            event.type === "run.updated" &&
            event.payload.id === parent.turn.runId &&
            event.payload.status === "completed",
        );
        yield* finishTurn(children[0]!, "First delegated report");
        yield* waitFor(
          first.workerThreadId!,
          0,
          (event) => event.type === "run.updated" && event.payload.status === "completed",
        );
        yield* worker.drain();
        yield* waitFor(
          origin,
          0,
          (event) =>
            event.type === "message.updated" &&
            event.payload.delegatedCompletion?.taskIds.includes(first.taskId!) === true,
        );
        yield* worker.drain();
        expect(main[1]?.turn.message.text).toContain("First delegated report");
        yield* runtime.tick;
        const raced = yield* Effect.all(
          [delegate("followup-a").pipe(Effect.result), delegate("followup-b").pipe(Effect.result)],
          { concurrency: 2 },
        );
        const [second] = raced.flatMap((result) =>
          result._tag === "Success" ? [result.success] : [],
        );
        expect(raced.filter((result) => result._tag === "Success")).toHaveLength(1);
        expect((yield* workerStore.find(botId, second!.id))?.autonomousRunId).toBe(run.id);
        expect(raced).toContainEqual(
          expect.objectContaining({
            _tag: "Failure",
            failure: expect.objectContaining({ code: "forbidden" }),
          }),
        );
        const childThread = second!.workerThreadId!;
        yield* tracker.awaitWorkspaceRelease(childThread);
        yield* worker.drain();
        const delegated = children.find(({ turn }) => turn.threadId === childThread)!;
        yield* finishTurn(delegated, "Second delegated report");
        yield* waitFor(
          childThread,
          0,
          (event) =>
            event.type === "run.updated" &&
            event.payload.id === delegated.turn.runId &&
            event.payload.status === "completed",
        );
        yield* worker.drain();
        yield* threads.dispatch(nativeMessage(childThread, "owner-takes-over-autonomous-worker"));
        yield* worker.drain();
        const owner = children.find(
          ({ turn }) =>
            turn.message.messageId === MessageId.make("owner-takes-over-autonomous-worker"),
        )!;
        expect(owner).toBeDefined();
        expect(
          (yield* bots.get({ botId })).workers.find(({ id }) => id === second!.id)?.status,
        ).toBe("running");
        const queueA = nativeMessage(childThread, "owner-queue-a");
        yield* threads.dispatch(queueA);
        expect(yield* threads.dispatch(queueA)).toMatchObject({ replayed: true });
        expect(
          yield* threads
            .dispatch({
              ...nativeMessage(first.workerThreadId!, "receipt-collision"),
              commandId: queueA.commandId,
            })
            .pipe(Effect.result),
        ).toMatchObject({ _tag: "Failure" });
        expect(
          (yield* bots.listRuns({ botId, scope: "worker_followup" })).items.some(
            ({ workerId }) => workerId === first.id,
          ),
        ).toBe(false);
        yield* threads.dispatch(nativeMessage(childThread, "owner-queue-b"));
        expect(yield* bots.listRuns({ botId, limit: 1 })).toMatchObject({
          items: [{ id: run.id }],
          nextCursor: null,
        });
        const firstPage = yield* bots.listRuns({ botId, scope: "worker_followup", limit: 1 });
        expect(firstPage.items).toHaveLength(1);
        expect(firstPage.nextCursor).not.toBeNull();
        const nextPage = yield* bots.listRuns({
          botId,
          scope: "worker_followup",
          limit: 1,
          cursor: firstPage.nextCursor!,
        });
        expect(nextPage.items[0]?.id).not.toBe(firstPage.items[0]?.id);
        yield* expectCode(bots.listRuns({ botId, cursor: firstPage.nextCursor! }), "invalid_input");
        const { runs: queued } = yield* orchestrator.getThreadRecords(childThread, ["runs"], {
          runStatuses: ["queued"],
        });
        const queuedId = (message: string) =>
          queued.find(({ userMessageId }) => userMessageId === message)!.id;
        const followups = () =>
          bots
            .listRuns({ botId, scope: "worker_followup" })
            .pipe(
              Effect.map(({ items }) => items.filter(({ workerId }) => workerId === second!.id)),
            );
        const displayed = () =>
          bots
            .get({ botId })
            .pipe(Effect.map(({ workers }) => workers.find(({ id }) => id === second!.id)));
        expect((yield* followups()).map(({ status }) => status)).toEqual([
          "queued",
          "queued",
          "running",
        ]);
        expect(yield* bots.stopRun({ botId, runId: run.id })).toMatchObject({ status: "stopped" });
        yield* worker.drain();
        expect(interrupts).toEqual([]);
        expect(
          (yield* orchestrator.getThreadRecords(childThread, ["runs"])).runs.find(
            ({ id }) => id === owner.turn.runId,
          )?.status,
        ).toBe("running");
        const awaitRunStatus = (
          runId: RunId,
          status: "starting" | "completed" | "interrupted" | "failed",
        ) =>
          waitFor(
            childThread,
            0,
            (event) =>
              event.type === "run.updated" &&
              event.payload.id === runId &&
              event.payload.status === status,
          );
        const projection = yield* ProjectionStore.ProjectionStoreV2;
        const canStartQueuedRun = projection.canStartQueuedRun;
        let queueMayStart = false;
        const gate = vi
          .spyOn(projection, "canStartQueuedRun")
          .mockImplementation((id) =>
            id === childThread && !queueMayStart ? Effect.succeed(false) : canStartQueuedRun(id),
          );
        const firstQueuedId = queuedId("owner-queue-a");
        const reorderedId = queuedId("owner-queue-b");
        yield* Effect.gen(function* () {
          yield* threads.dispatch({
            type: "queued-run.reorder",
            commandId: CommandId.make("move-worker-b-first"),
            threadId: childThread,
            runId: reorderedId,
            beforeRunId: firstQueuedId,
          });
          yield* finishTurn(owner, "Owner finished independently");
          yield* awaitRunStatus(owner.turn.runId, "completed");
          yield* worker.drain();
          yield* runtime.tick;
          expect(yield* displayed()).toMatchObject({
            status: "queued",
            latestFollowupRunId: BotRunId.make(`worker-followup:${reorderedId}`),
          });

          const inspected = yield* Deferred.make<void>();
          const promoted = yield* Deferred.make<void>();
          const getThreadRecords = orchestrator.getThreadRecords;
          const read = vi
            .spyOn(orchestrator, "getThreadRecords")
            .mockImplementation((id, fields, filter) =>
              getThreadRecords(id, fields, filter).pipe(
                Effect.tap(({ runs }) =>
                  id === childThread &&
                  fields.includes("runs") &&
                  runs?.some((run) => run.id === reorderedId && run.status === "queued")
                    ? Deferred.succeed(inspected, undefined).pipe(
                        Effect.andThen(Deferred.await(promoted)),
                      )
                    : Effect.void,
                ),
              ),
            );
          yield* Effect.gen(function* () {
            const stop = yield* bots
              .stopWorker({ botId, workerId: second!.id })
              .pipe(Effect.forkScoped);
            yield* Deferred.await(inspected);
            read.mockRestore();
            queueMayStart = true;
            yield* orchestrator.dispatch({
              type: "queued-run.start",
              commandId: CommandId.make("promote-reordered-worker-b"),
              threadId: childThread,
              runId: reorderedId,
            });
            queueMayStart = false;
            yield* awaitRunStatus(reorderedId, "starting");
            yield* worker.drain();
            yield* Deferred.succeed(promoted, undefined);
            yield* Fiber.join(stop);
          }).pipe(Effect.ensuring(Effect.sync(() => read.mockRestore())));
          yield* worker.drain();
          yield* awaitRunStatus(reorderedId, "interrupted");
          const receipts = yield* CommandReceiptStore.CommandReceiptStoreV2;
          expect(
            Option.getOrUndefined(
              yield* receipts.getByCommandId(CommandId.make(`y3-bot-worker-stop:${reorderedId}`)),
            ),
          ).toMatchObject({ commandType: "run.interrupt", status: "accepted" });
          expect(
            (yield* getThreadRecords(childThread, ["runs"], { runIds: [firstQueuedId] })).runs[0]
              ?.status,
          ).toBe("queued");
          expect(interrupts).toEqual([
            ProviderTurnId.make(
              `provider-turn:${children.find(({ turn }) => turn.runId === reorderedId)!.turn.attemptId}`,
            ),
          ]);
        }).pipe(Effect.ensuring(Effect.sync(() => gate.mockRestore())));

        yield* orchestrator.dispatch({
          type: "queued-run.start",
          commandId: CommandId.make("start-worker-a"),
          threadId: childThread,
          runId: firstQueuedId,
        });
        yield* awaitRunStatus(firstQueuedId, "starting");
        yield* worker.drain();
        const selfInterrupted = children.find(({ turn }) => turn.runId === firstQueuedId)!;
        yield* interrupt(
          children,
          ProviderTurnId.make(`provider-turn:${selfInterrupted.turn.attemptId}`),
        );
        yield* awaitRunStatus(firstQueuedId, "interrupted");
        yield* runtime.tick;
        expect(yield* displayed()).toMatchObject({ status: "stopped", summary: null });
        expect(
          (yield* orchestrator.getThreadRecords(childThread, ["turnItems"], {
            turnItemRunId: firstQueuedId,
            turnItemTypes: ["run_interrupt_request"],
          })).turnItems,
        ).toEqual([]);

        yield* threads.dispatch(nativeMessage(childThread, "owner-after-stop"));
        yield* worker.drain();
        const failed = children.find(({ turn }) => turn.message.messageId === "owner-after-stop")!;
        yield* Queue.offer(failed.events, {
          type: "turn.terminal",
          status: "failed",
          driver: failed.turn.providerThread.driver,
          providerThreadId: failed.turn.providerThread.id,
          providerTurnId: ProviderTurnId.make(`provider-turn:${failed.turn.attemptId}`),
          runOrdinal: failed.turn.runOrdinal,
          threadDisposition: "reusable",
          failureItemOrdinal: 1,
          failure: {
            class: "provider_error",
            code: null,
            retryable: false,
            message: "Exact follow-up failure",
          },
        });
        yield* awaitRunStatus(failed.turn.runId, "failed");
        yield* runtime.tick;
        expect(yield* displayed()).toMatchObject({
          status: "failed",
          summary: "Exact follow-up failure",
        });
        yield* threads.dispatch(nativeMessage(childThread, "owner-after-failure"));
        yield* worker.drain();
        const resumed = children.find(
          ({ turn }) => turn.message.messageId === "owner-after-failure",
        )!;
        yield* finishTurn(resumed, "Follow-up after failure");
        yield* awaitRunStatus(resumed.turn.runId, "completed");
        yield* worker.drain();
        return {
          botId,
          workerId: second!.id,
          threadId: childThread,
          nativeRunId: resumed.turn.runId,
        };
      }).pipe(Effect.provide(runtime.layer), Effect.scoped);
      const afterStartup = harness(config, {
        adapters: [scripted(0, config.baseDir, main), scripted(1, config.baseDir, children)],
      });
      const startsBeforeRestart = children.length;
      yield* Effect.gen(function* () {
        const bots = yield* getBots;
        const store = yield* makeRunStore;
        yield* afterStartup.tick;
        const worker = (yield* bots.get({ botId: persisted.botId })).workers.find(
          ({ id }) => id === persisted.workerId,
        )!;
        expect(worker).toMatchObject({ status: "completed", summary: "Follow-up after failure" });
        const run = yield* store.findRun(persisted.botId, worker.latestFollowupRunId!);
        expect(run).toMatchObject({
          status: "completed",
          nativeRunId: persisted.nativeRunId,
          targetThreadId: persisted.threadId,
          publishedAt: worker.reportedBackAt,
        });
        expect(run?.publishedAt).toBeTruthy();
        yield* afterStartup.tick;
        expect(yield* store.findRun(persisted.botId, run!.id)).toEqual(run);
        expect(children).toHaveLength(startsBeforeRestart);
      }).pipe(Effect.provide(afterStartup.layer));
    }).pipe(Effect.provide(node)),
);

it.effect("switches the Home model through a lazy strict provider", () =>
  Effect.gen(function* () {
    const config = yield* makeConfig;
    const turns: McpToolkitSupport.ScriptedStartedTurn[] = [];
    const { botCapabilities, ...claude } = scripted(1, config.baseDir, turns);
    let loads = 0;
    const runtime = harness(config, {
      adapters: Effect.gen(function* () {
        const lazy = yield* makeLazyProviderAdapter({
          instanceId: claude.instanceId,
          driver: claude.driver,
          botCapabilities,
          getCapabilities: claude.getCapabilities,
          planSelectionTransition: claude.planSelectionTransition,
          loadModule: async () => {
            loads++;
            return claude;
          },
          create: Effect.succeed,
        });
        return [adapters[0]!, lazy];
      }),
    });
    yield* Effect.gen(function* () {
      const bots = yield* getBots;
      const identity = yield* ServerEnvironment.ServerEnvironmentIdentity;
      const threads = yield* ThreadManagementService.ThreadManagementService;
      const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
      const registry = yield* ProviderAdapterRegistry.ProviderAdapterRegistryV2;
      expect(yield* BotBridge.readBotCapabilities(yield* registry.get(claude.instanceId))).toEqual({
        ...(yield* verifiedBotCapabilities),
        hostAccess: "unsupported",
      });
      expect(
        yield* bots
          .create({
            ...botInput(yield* identity.getEnvironmentId),
            defaultModelSelection: models[1],
            permissionCeiling: "approval-required",
          })
          .pipe(Effect.flip),
      ).toMatchObject({ reason: "non_readonly_unsupported" });
      const {
        bot,
        chats: [home],
      } = yield* bots.create(botInput(yield* identity.getEnvironmentId));
      yield* expectCode(
        bots.migrateChatRuntime({ botId: bot.id, chatId: home!.id, modelSelection: models[1] }),
        "invalid_input",
      );
      yield* bots.update({ botId: bot.id, defaultModelSelection: models[1] });
      const shell = yield* threads.getThreadShell(home!.threadId);
      expect(shell?.modelSelection).toEqual(BotBridge.toModelSelection(models[1]));
      expect(loads).toBe(0);
      yield* threads.dispatch(
        nativeMessage(home!.threadId, "native-after-migration", undefined, shell!.modelSelection),
      );
      yield* worker.drain();
      expect(loads).toBe(1);
      expect(turns.map(({ turn }) => turn.message.messageId)).toEqual(["native-after-migration"]);
    }).pipe(Effect.provide(runtime.layer));
  }).pipe(Effect.provide(node)),
);

const codeyModel = { providerInstanceId: ProviderInstanceId.make("codey"), model: "test-codey" };
const codeyDriver = ProviderDriverKind.make("codey");
const codeyFixture = (
  config: ServerConfig.ServerConfig["Service"],
  turns: McpToolkitSupport.ScriptedStartedTurn[],
  responses: ProviderAdapter.ProviderAdapterRuntimeRequestResponseInput[],
  options?: {
    readonly beforeApprovalSend?: Effect.Effect<void>;
    readonly beforeProjectLookup?: NonNullable<
      Parameters<typeof harness>[1]
    >["beforeProjectLookup"];
    readonly beforeApprovalWrite?: Effect.Effect<void>;
    readonly afterRuntimeResponse?: (
      response: ProviderAdapter.ProviderAdapterRuntimeRequestResponseInput,
    ) => Effect.Effect<void, ProviderAdapter.ProviderAdapterRuntimeRequestResponseError>;
    readonly onSessionOpen?: (
      input: ProviderAdapter.ProviderAdapterOpenSessionInput,
    ) => Effect.Effect<void>;
    readonly beforeHomeModelDispatch?: NonNullable<
      Parameters<typeof harness>[1]
    >["beforeHomeModelDispatch"];
    readonly strictV3?: boolean;
    readonly strictV4?: () => boolean;
    readonly onHostClose?: Effect.Effect<void>;
    readonly processSpawner?: ChildProcessSpawner.ChildProcessSpawner["Service"];
    readonly journalProcess?: (
      input: ProviderAdapter.ProviderAdapterOpenSessionInput,
    ) => { pgid: number; exitProof?: Effect.Effect<void> } | undefined;
    readonly afterNativeThreadLoad?: (thread: OrchestrationV2ProviderThread) => Effect.Effect<void>;
    readonly onSessionClose?: (threadId: ThreadId) => Effect.Effect<void>;
    readonly beforeCapabilityProbe?: Effect.Effect<void>;
    readonly onMcpThreadRevoked?: NonNullable<Parameters<typeof harness>[1]>["onMcpThreadRevoked"];
    readonly onMcpIssued?: NonNullable<Parameters<typeof harness>[1]>["onMcpIssued"];
    readonly skills?: ServerProvider["skills"];
    readonly workspaceSnapshots?: ServerProvider["workspaceSnapshots"];
    readonly opened?: ProviderAdapter.ProviderAdapterOpenSessionInput[];
    readonly onCapabilityProbe?: () => void;
    readonly freshAdapterWrappers?: boolean;
    readonly settings?: Parameters<typeof ServerSettings.layerTest>[0];
  },
) => {
  const base = McpToolkitSupport.makeScriptedProviderAdapter({
    instanceId: codeyModel.providerInstanceId,
    model: codeyModel.model,
    driver: codeyDriver,
    cwd: config.baseDir,
    capabilities: CodexProviderCapabilities,
    turns,
    onInterrupt: ({ providerTurnId }) =>
      Effect.gen(function* () {
        const { turn, events } = turns.find(
          ({ turn }) => `provider-turn:${turn.attemptId}` === providerTurnId,
        )!;
        yield* Queue.offer(events, {
          type: "turn.terminal",
          driver: codeyDriver,
          providerThreadId: turn.providerThread.id,
          providerTurnId,
          runOrdinal: turn.runOrdinal,
          status: "interrupted",
          failure: null,
          threadDisposition: "reusable",
        });
      }),
  });
  return harness(config, {
    ...(options?.beforeProjectLookup === undefined
      ? {}
      : { beforeProjectLookup: options.beforeProjectLookup }),
    ...(options?.processSpawner === undefined ? {} : { processSpawner: options.processSpawner }),
    ...(options?.onMcpThreadRevoked === undefined
      ? {}
      : { onMcpThreadRevoked: options.onMcpThreadRevoked }),
    ...(options?.onMcpIssued === undefined ? {} : { onMcpIssued: options.onMcpIssued }),
    ...(options?.freshAdapterWrappers ? { freshAdapterWrappers: true } : {}),
    ...(options?.beforeHomeModelDispatch === undefined
      ? {}
      : { beforeHomeModelDispatch: options.beforeHomeModelDispatch }),
    additionalProviders: [
      {
        instanceId: codeyModel.providerInstanceId,
        driver: codeyDriver,
        enabled: true,
        installed: true,
        status: "ready",
        version: null,
        checkedAt: "2026-01-01T00:00:00.000Z",
        skills: options?.skills ?? [],
        ...(options?.workspaceSnapshots === undefined
          ? {}
          : { workspaceSnapshots: options.workspaceSnapshots }),
        slashCommands: [],
        auth: { status: "authenticated" },
        models: [
          { slug: codeyModel.model, name: "Test Codey", isCustom: false, capabilities: null },
        ],
      },
    ],
    settings: {
      defaultRuntimeMode: "full-access",
      providerInstances: {
        [codeyModel.providerInstanceId]: { driver: codeyDriver, enabled: true },
      },
      ...options?.settings,
    },
    adapters: [
      ...adapters,
      {
        ...base,
        botCapabilities: verifiedBotCapabilities.pipe(
          Effect.tap(() =>
            Effect.sync(() => options?.onCapabilityProbe?.()).pipe(
              Effect.andThen(options?.beforeCapabilityProbe ?? Effect.void),
            ),
          ),
          Effect.map(
            (readOnly) =>
              ({
                ...readOnly,
                strictWritable: {
                  protocolVersion: 2,
                  sandbox: "workspace-write",
                  backend: "darwin-seatbelt",
                  approval: "acp_request_permission_once",
                  approvalTools: ["edit", "write", "bash", "mcp"],
                  mcpIsolation: "gateway_only",
                  skillsIsolation: "allowlist_only",
                  workerNetwork: "deny",
                  status: "supported",
                  runtimeModes: ["approval-required"],
                  reasons: [],
                },
                ...(options?.strictV4?.() === true
                  ? {
                      strictHostAccess: {
                        protocolVersion: 4,
                        status: "supported",
                        platform: "darwin",
                        backend: "darwin-host-managed",
                        accessScope: "host",
                        permissionSemantics: "host_full_access",
                        runtimeModes: ["full-access"],
                        mcpIsolation: "gateway_only",
                        skillsIsolation: "allowlist_only",
                        hostNetwork: "allow",
                        localDevices: "allow",
                        reasons: [],
                      },
                    }
                  : {}),
                ...(options?.strictV3
                  ? {
                      strictPermissions: {
                        protocolVersion: 3,
                        sandbox: "workspace-write",
                        backend: "darwin-seatbelt",
                        approval: "bounded_permission_modes",
                        permissionSemantics: "workspace_bound",
                        approvalTools: ["edit", "write", "bash", "mcp"],
                        mcpIsolation: "gateway_only",
                        skillsIsolation: "allowlist_only",
                        workerNetwork: "deny",
                        status: "supported",
                        runtimeModes: [
                          "approval-required",
                          "auto-accept-edits",
                          "auto",
                          "full-access",
                        ],
                        reasons: [],
                      },
                    }
                  : {}),
              }) as const,
          ),
        ),
        openSession: (input) =>
          base.openSession(input).pipe(
            Effect.tap(() =>
              Effect.gen(function* () {
                options?.opened?.push(input);
                yield* options?.onSessionOpen?.(input) ?? Effect.void;
                const process = options?.journalProcess?.(input);
                if (process !== undefined) {
                  const record = yield* CodeyBotProcessJournal;
                  let forget = Effect.void;
                  const confirmExit = (
                    process.exitProof ?? Effect.die("Child exit not confirmed")
                  ).pipe(Effect.andThen(Effect.suspend(() => forget)));
                  forget = yield* record!(process.pgid, confirmExit).pipe(
                    Effect.orDie,
                    Effect.map(Effect.orDie),
                  );
                  if (process.exitProof !== undefined)
                    yield* Effect.addFinalizer(() => confirmExit);
                }
                if (options?.onSessionClose !== undefined)
                  yield* Effect.addFinalizer(() => options.onSessionClose!(input.threadId));
                const close = options?.onHostClose;
                if (
                  close !== undefined &&
                  input.botPolicy !== undefined &&
                  "effectiveAccessScope" in input.botPolicy &&
                  input.botPolicy.effectiveAccessScope === "host"
                )
                  yield* Effect.addFinalizer(() => close);
              }),
            ),
            Effect.map((session) => ({
              ...session,
              ensureThread: (request) =>
                session
                  .ensureThread(request)
                  .pipe(
                    Effect.tap((thread) => options?.afterNativeThreadLoad?.(thread) ?? Effect.void),
                  ),
              respondToRuntimeRequest: (response) =>
                Effect.gen(function* () {
                  if (response.decision === "accept") {
                    yield* options?.beforeApprovalSend ?? Effect.void;
                    const scope = yield* Effect.scope;
                    if (!(yield* input.authorizeBotApproval?.(scope) ?? Effect.succeed(false))) {
                      responses.push({ requestId: response.requestId, decision: "cancel" });
                      return;
                    }
                    yield* options?.beforeApprovalWrite ?? Effect.void;
                  }
                  responses.push(response);
                }).pipe(
                  Effect.scoped,
                  Effect.mapError(
                    (cause) =>
                      new ProviderAdapter.ProviderAdapterRuntimeRequestResponseError({
                        driver: session.driver,
                        requestId: response.requestId,
                        cause,
                      }),
                  ),
                  Effect.andThen(options?.afterRuntimeResponse?.(response) ?? Effect.void),
                ),
            })),
          ),
      },
    ],
  });
};

it.effect.each(["Skill", "MCP"] as const)(
  "keeps the pending Home model when %s compatibility drifts after the settings save",
  (drift) =>
    Effect.gen(function* () {
      const config = yield* makeConfig;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const skill = path.join(config.baseDir, "SKILL.md");
      const skillContents =
        "---\nname: review\ndescription: Review changes.\n---\nReview carefully.\n";
      yield* fs.writeFileString(skill, skillContents);
      let deferModel = true;
      const runtime = codeyFixture(config, [], [], {
        skills: [{ name: "review", path: skill, enabled: true }],
        settings: { mcpServers: { notes: fixtureMcpHttp } },
        beforeHomeModelDispatch: (command) =>
          deferModel
            ? Effect.fail(new Orchestrator.OrchestratorProviderSelectionBusyError(command))
            : Effect.void,
      });
      yield* Effect.gen(function* () {
        const bots = yield* getBots;
        const identity = yield* ServerEnvironment.ServerEnvironmentIdentity;
        const store = yield* BotStore.BotStore;
        const threads = yield* ThreadManagementService.ThreadManagementService;
        const projects = yield* ProjectService.ProjectService;
        const {
          bot: { id: botId },
          chats: [home],
        } = yield* bots.create({
          ...botInput(yield* identity.getEnvironmentId),
          defaultModelSelection: codeyModel,
          enabledSkills: ["review"],
          enabledMcpServers: ["notes"],
        });
        const pins = yield* store.skillPins(botId);
        expect(pins).toContainEqual(
          expect.objectContaining({ name: "review", path: yield* fs.realPath(skill) }),
        );
        const project = yield* projects.getById(home!.projectId!);
        const homeMcp = path.join(Option.getOrThrow(project).workspaceRoot, ".mcp.json");
        yield* bots.update({ botId, defaultModelSelection: models[1] });
        deferModel = false;
        if (drift === "Skill")
          yield* fs.writeFileString(skill, `${skillContents}Unauthorized edit.`);
        else yield* fs.writeFileString(homeMcp, JSON.stringify({ mcpServers: { notes: {} } }));

        yield* runtime.tick;
        expect((yield* bots.get({ botId })).chats[0]).toMatchObject({
          frozenModelSelection: codeyModel,
          homeModelSyncPending: true,
        });
        expect((yield* threads.getThreadShell(home!.threadId))?.modelSelection).toEqual(
          BotBridge.toModelSelection(codeyModel),
        );
        expect(yield* store.skillPins(botId)).toEqual(pins);

        if (drift === "Skill") yield* fs.writeFileString(skill, skillContents);
        else yield* fs.remove(homeMcp);
        yield* runtime.tick;
        const reconciled = (yield* bots.get({ botId })).chats[0];
        expect(reconciled?.frozenModelSelection).toEqual(models[1]);
        expect(reconciled).not.toHaveProperty("homeModelSyncPending");
        expect(yield* store.skillPins(botId)).toEqual(pins);
      }).pipe(Effect.provide(BotStore.layer.pipe(Layer.provideMerge(runtime.layer))));
    }).pipe(Effect.provide(node)),
);

it.effect.each(["home_only", "home_and_idle_jobs"] as const)(
  "syncs Home with %s despite a changed Skill pin scoped to a Job checkout",
  (modelSyncScope) =>
    Effect.gen(function* () {
      const config = yield* makeConfig;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const checkout = yield* fs
        .makeTempDirectoryScoped({ prefix: "bot-model-skill-job-" })
        .pipe(Effect.flatMap(fs.realPath));
      const homeSkill = path.join(config.baseDir, "home-skill.md");
      const jobSkill = path.join(checkout, "job-skill.md");
      const skill = "---\nname: review\ndescription: Review changes.\n---\nReview carefully.\n";
      yield* fs.writeFileString(homeSkill, skill);
      yield* fs.writeFileString(jobSkill, skill);
      const runtime = codeyFixture(config, [], [], {
        skills: [{ name: "review", path: homeSkill, enabled: true }],
        workspaceSnapshots: [
          {
            cwd: checkout,
            checkedAt: "2026-01-01T00:00:00.000Z",
            slashCommands: [],
            skills: [{ name: "review", path: jobSkill, enabled: true, scope: "project" }],
          },
        ],
      });
      yield* Effect.gen(function* () {
        const bots = yield* getBots;
        const identity = yield* ServerEnvironment.ServerEnvironmentIdentity;
        const store = yield* BotStore.BotStore;
        const threads = yield* ThreadManagementService.ThreadManagementService;
        const project = yield* initGitProject("model-skill-job", checkout);
        const {
          bot,
          chats: [home],
        } = yield* bots.create({
          ...botInput(yield* identity.getEnvironmentId),
          defaultModelSelection: codeyModel,
          enabledSkills: ["review"],
          authorizedProjectIds: [project.id],
        });
        const botId = bot.id;
        const job = yield* bots.createChat({ botId, projectId: project.id, title: "Project Job" });
        expect(yield* store.skillPins(botId)).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              projectId: home!.projectId,
              path: yield* fs.realPath(homeSkill),
            }),
            expect.objectContaining({ projectId: project.id, path: jobSkill }),
          ]),
        );
        if (modelSyncScope === "home_only") {
          const switched = yield* bots.update({ botId, defaultModelSelection: models[1] });
          expect(switched.modelSync?.home).toBe("applied");
        }
        yield* fs.writeFileString(jobSkill, `${skill}Unauthorized edit.`);
        const selection = { ...codeyModel, options: [{ id: "reasoningEffort", value: "high" }] };
        const updated = yield* bots.update({
          botId,
          defaultModelSelection: selection,
          modelSyncScope,
        });
        expect(updated.modelSync).toMatchObject({
          home: "applied",
          jobs: modelSyncScope === "home_only" ? [] : [{ chatId: job.id, status: "incompatible" }],
        });
        const chats = (yield* bots.get({ botId })).chats;
        expect(chats.find(({ id }) => id === home!.id)?.frozenModelSelection).toEqual(selection);
        expect(chats.find(({ id }) => id === home!.id)).not.toHaveProperty("homeModelSyncPending");
        expect(chats.find(({ id }) => id === job.id)?.frozenModelSelection).toEqual(codeyModel);
        expect((yield* threads.getThreadShell(home!.threadId))?.modelSelection).toEqual(
          BotBridge.toModelSelection(selection),
        );
        expect((yield* threads.getThreadShell(job.threadId))?.modelSelection).toEqual(
          BotBridge.toModelSelection(codeyModel),
        );
      }).pipe(Effect.provide(BotStore.layer.pipe(Layer.provideMerge(runtime.layer))));
    }).pipe(Effect.provide(node)),
);

it.effect(
  "uses supervised Codey authority for Home, Jobs, automations and Workers without escalating",
  () =>
    Effect.gen(function* () {
      const config = yield* makeConfig;
      const turns: McpToolkitSupport.ScriptedStartedTurn[] = [];
      const runtime = codeyFixture(config, turns, []);
      yield* Effect.gen(function* () {
        const bots = yield* getBots;
        const identity = yield* ServerEnvironment.ServerEnvironmentIdentity;
        const threads = yield* ThreadManagementService.ThreadManagementService;
        const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
        const tracker = yield* WorktreeSetupTracker.WorktreeSetupTracker;
        const client = yield* RpcTest.makeClient(Y3BotsRpcGroup);
        const input = {
          ...botInput(yield* identity.getEnvironmentId),
          defaultModelSelection: codeyModel,
        };
        expect(
          yield* bots.create({ ...input, permissionCeiling: "auto" }).pipe(Effect.flip),
        ).toMatchObject({ reason: "runtime_mode_unsupported" });
        const {
          bot,
          chats: [home],
        } = yield* bots.create({ ...input, permissionCeiling: "approval-required" });
        const botId = bot.id;
        const project = yield* initGitProject();
        yield* bots.authorizeProject({ botId, projectId: project.id, confirmed: true });
        const job = yield* bots.createChat({ botId, title: "Codey job", projectId: project.id });
        expect(home?.permissionCeiling).toBe("approval-required");
        expect(job.permissionCeiling).toBe("approval-required");
        expect(
          yield* bots
            .createChat({
              botId,
              title: "Unsupported runtime",
              projectId: project.id,
              permissionCeiling: "full-access",
            })
            .pipe(Effect.flip),
        ).toMatchObject({ reason: "runtime_mode_unsupported" });
        const automation = yield* bots.upsertAutomation(scheduled(botId));
        const run = yield* bots.runAutomationNow({
          botId,
          automationId: automation.id,
          clientRequestId: BotClientRequestId.make("codey-auto"),
        });
        yield* worker.drain();
        expect(run.targetThreadId).toBe(home!.threadId);
        expect(turns[0]?.turn.runtimePolicy.runtimeMode).toBe("approval-required");
        yield* finishTurn(turns[0]!, "Home automation ran");
        yield* waitFor(
          home!.threadId,
          0,
          (event) => event.type === "run.updated" && event.payload.status === "completed",
        );
        yield* threads.dispatch(nativeMessage(job.threadId, "codey-job"));
        yield* worker.drain();
        yield* waitFor(
          job.threadId,
          0,
          (event) => event.type === "provider-turn.updated" && event.payload.status === "running",
        );
        const delegate = (
          chatId: BotChatId,
          key: string,
          permissionCeiling: "full-access" | "approval-required",
        ) =>
          client[rpc.delegateWorker]({
            botId,
            chatId,
            clientRequestId: BotClientRequestId.make(key),
            projectId: project.id,
            title: "Codey Worker",
            prompt: "Review without escalation",
            modelSelection: codeyModel,
            permissionCeiling,
          });
        expect(
          (yield* delegate(job.id, "escalation", "full-access").pipe(Effect.result))._tag,
        ).toBe("Failure");
        const child = yield* delegate(job.id, "supervised", "approval-required");
        expect(child.permissionCeiling).toBe("approval-required");
        yield* tracker.awaitWorkspaceRelease(child.workerThreadId!);
        yield* worker.drain();
        yield* waitFor(
          child.workerThreadId!,
          0,
          (event) => event.type === "provider-turn.updated" && event.payload.status === "running",
        );
        expect(
          turns.find(({ turn }) => turn.threadId === child.workerThreadId)?.turn.runtimePolicy
            .runtimeMode,
        ).toBe("approval-required");
        const readonly = yield* bots.createChat({
          botId,
          title: "Read-only",
          projectId: project.id,
          permissionCeiling: "read-only",
        });
        yield* expectCode(delegate(readonly.id, "read-only", "approval-required"), "forbidden");
      }).pipe(Effect.provide(runtime.layer));
    }).pipe(Effect.provide(node)),
);

it.effect("rejects a concurrent Host open and send after the permission epoch is revoked", () =>
  Effect.gen(function* () {
    const config = yield* makeConfig;
    const readingOldPolicy = yield* Deferred.make<void>();
    const continueOpen = yield* Deferred.make<void>();
    const committed = yield* Deferred.make<void>();
    const opened: ProviderAdapter.ProviderAdapterOpenSessionInput[] = [];
    const turns: McpToolkitSupport.ScriptedStartedTurn[] = [];
    const issued: ThreadId[] = [];
    let pauseProbe = false;
    let revoking = false;
    const runtime = codeyFixture(config, turns, [], {
      opened,
      strictV3: true,
      strictV4: () => true,
      beforeCapabilityProbe: Effect.suspend(() => {
        if (!pauseProbe) return Effect.void;
        pauseProbe = false;
        return Deferred.succeed(readingOldPolicy, undefined).pipe(
          Effect.andThen(Deferred.await(continueOpen)),
        );
      }),
      onMcpThreadRevoked: () =>
        revoking ? Deferred.succeed(committed, undefined).pipe(Effect.asVoid) : Effect.void,
      onMcpIssued: (threadId) =>
        Effect.sync(() => {
          issued.push(threadId);
        }),
    });
    yield* Effect.gen(function* () {
      const bots = yield* getBots;
      const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
      const manager = yield* ProviderSessionManager.ProviderSessionManagerV2;
      const host = yield* (yield* ServerEnvironment.ServerEnvironmentIdentity).getEnvironmentId;
      const {
        bot,
        chats: [home],
      } = yield* bots.create({
        ...botInput(host),
        defaultModelSelection: codeyModel,
        permissionCeiling: "full-access",
      });
      const granted = yield* bots.grantHostAccess({
        botId: bot.id,
        expectedUpdatedAt: bot.updatedAt,
        confirmed: true,
      });
      yield* bots.sendChatMessage({
        botId: bot.id,
        chatId: home!.id,
        text: "Host turn",
        clientRequestId: BotClientRequestId.make("epoch-turn"),
      });
      yield* worker.drain();
      expect(turns).toHaveLength(1);
      const { turn } = turns[0]!;
      const warm = Option.getOrThrow(yield* manager.get(turn.providerThread.providerSessionId!));
      const issueCount = issued.length;
      const launchCount = opened.length;
      pauseProbe = true;
      const staleOpen = yield* manager
        .open({
          threadId: home!.threadId,
          providerSessionId: ProviderSessionId.make("racing-host-open"),
          modelSelection: turn.modelSelection,
          runtimePolicy: turn.runtimePolicy,
        })
        .pipe(Effect.result, Effect.forkScoped);
      yield* Deferred.await(readingOldPolicy);
      revoking = true;
      const revoke = yield* bots
        .revokeHostAccess({ botId: bot.id, expectedUpdatedAt: granted.updatedAt })
        .pipe(Effect.forkScoped);
      yield* Deferred.await(committed);
      expect(yield* warm.startTurn(turn).pipe(Effect.result)).toMatchObject({
        _tag: "Failure",
        failure: { cause: "Bot permissions changed before dispatch." },
      });
      yield* Deferred.succeed(continueOpen, undefined);
      expect((yield* Fiber.join(staleOpen))._tag).toBe("Failure");
      yield* Fiber.join(revoke);
      expect(issued).toHaveLength(issueCount);
      expect(opened).toHaveLength(launchCount);
      expect(turns).toHaveLength(1);
    }).pipe(Effect.provide(runtime.layer));
  }).pipe(Effect.provide(node)),
);

it.effect.each(["confirmed", "unconfirmed", "late chat", "late global"] as const)(
  "fences Job runtime downgrade with %s teardown",
  (outcome) =>
    Effect.gen(function* () {
      const config = yield* makeConfig;
      const closing = yield* Deferred.make<void>();
      const finishClose = yield* Deferred.make<void>();
      const closedLate = yield* Deferred.make<void>();
      const late = outcome.startsWith("late");
      const logs = Logger.layer([
        Logger.make(({ message }) => {
          if (
            Array.isArray(message) &&
            message[0] === "orchestration-v2.provider-session-scope-close-completed-late"
          )
            Deferred.doneUnsafe(closedLate, Effect.void);
        }),
      ]);
      const turns: McpToolkitSupport.ScriptedStartedTurn[] = [];
      const opened: ProviderAdapter.ProviderAdapterOpenSessionInput[] = [];
      let jobThread: ThreadId | undefined;
      let exitProved = false;
      const runtime = codeyFixture(config, turns, [], {
        strictV3: true,
        opened,
        journalProcess: ({ threadId }) =>
          outcome === "unconfirmed" && threadId === jobThread
            ? {
                pgid: 926_460,
                exitProof: Effect.suspend(() =>
                  exitProved ? Effect.void : Effect.die("Exit not confirmed"),
                ),
              }
            : undefined,
        onSessionClose: (threadId) =>
          Effect.suspend(() =>
            threadId !== jobThread
              ? Effect.void
              : Deferred.succeed(closing, undefined).pipe(
                  Effect.andThen(Deferred.await(finishClose)),
                ),
          ),
      });
      yield* Effect.gen(function* () {
        const bots = yield* getBots;
        const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        const manager = yield* ProviderSessionManager.ProviderSessionManagerV2;
        const bridge = yield* BotBridge.BotExecutionBridge;
        const mcp = yield* McpProviderSessions.McpProviderSessions;
        const host = yield* (yield* ServerEnvironment.ServerEnvironmentIdentity).getEnvironmentId;
        const { bot } = yield* bots.create({
          ...botInput(host),
          defaultModelSelection: codeyModel,
          permissionCeiling: "approval-required",
        });
        const job = yield* bots.createChat({ botId: bot.id, title: "Warm job" });
        jobThread = job.threadId;
        const target = { botId: bot.id, chatId: job.id };
        const providerThreads = orchestrator.getThreadRecords(job.threadId, ["providerThreads"]);
        yield* bots.sendChatMessage({
          ...target,
          text: "Warm it up",
          clientRequestId: BotClientRequestId.make("warm-job"),
        });
        yield* worker.drain();
        const started = turns[0]!;
        const sessionId = started.turn.providerThread.providerSessionId!;
        yield* finishTurn(started, "Ready");
        yield* waitFor(
          job.threadId,
          0,
          (event) =>
            event.type === "run.updated" &&
            event.payload.id === started.turn.runId &&
            event.payload.status === "completed",
        );
        yield* worker.drain();
        expect((yield* providerThreads).providerThreads[0]?.nativeThreadRef).toMatchObject({
          nativeId: expect.any(String),
        });
        expect(yield* manager.isLive(sessionId)).toBe(true);
        const downgrade =
          outcome === "late global"
            ? bots.update({ botId: bot.id, permissionCeiling: "read-only" }).pipe(Effect.asVoid)
            : bots
                .migrateChatRuntime({ ...target, permissionCeiling: "read-only" })
                .pipe(Effect.asVoid);
        const migrated = yield* downgrade.pipe(
          Effect.result,
          Effect.ensuring(Deferred.succeed(closing, undefined)),
          Effect.forkScoped,
        );
        yield* Deferred.await(closing);
        const credentialDuringClose = yield* mcp.read(job.threadId);
        const epochDuringClose = yield* bridge.permissionEpoch(job.threadId).pipe(Effect.result);
        const resultDuringClose = migrated.pollUnsafe();
        if (late) yield* TestClock.adjust("31 seconds");
        else yield* Deferred.succeed(finishClose, undefined);
        const result = yield* Fiber.join(migrated);
        expect(resultDuringClose, JSON.stringify(result)).toBeUndefined();
        expect(credentialDuringClose).toBeUndefined();
        expect(epochDuringClose).toMatchObject({
          _tag: "Failure",
          failure: { reason: "host_access_teardown_unconfirmed" },
        });
        expect(yield* manager.isLive(sessionId)).toBe(false);
        expect((yield* providerThreads).providerThreads[0]?.nativeThreadRef).toBeNull();
        if (outcome === "confirmed") {
          expect(result._tag).toBe("Success");
          expect(
            (yield* bots.get({ botId: bot.id })).chats.find(({ id }) => id === job.id)
              ?.permissionCeiling,
          ).toBe("read-only");
        } else {
          expect(result).toMatchObject({
            _tag: "Failure",
            failure: { reason: "host_access_teardown_unconfirmed" },
          });
          expect(
            (yield* manager
              .open({
                threadId: job.threadId,
                providerSessionId: sessionId,
                modelSelection: started.turn.modelSelection,
                runtimePolicy: started.turn.runtimePolicy,
              })
              .pipe(Effect.result))._tag,
          ).toBe("Failure");
          expect(yield* downgrade.pipe(Effect.flip)).toMatchObject({
            reason: "host_access_teardown_unconfirmed",
          });
          if (late) {
            yield* Deferred.succeed(finishClose, undefined);
            yield* Deferred.await(closedLate);
          } else {
            exitProved = true;
          }
          yield* downgrade;
          yield* bridge.permissionEpoch(job.threadId);
          yield* bots.sendChatMessage({
            ...target,
            clientRequestId: BotClientRequestId.make("fresh-job"),
            text: "Start clean",
          });
          yield* worker.drain();
          expect(turns).toHaveLength(2);
          expect(turns[1]?.turn.runtimePolicy.interactionMode).toBe("plan");
          expect(opened).toHaveLength(2);
          expect(opened[1]?.initialNativeThreadId).toBeUndefined();
          jobThread = undefined;
        }
      }).pipe(Effect.provide(runtime.layer.pipe(Layer.provideMerge(logs))));
    }).pipe(Effect.provide(node)),
);

it.effect("rejects stale Home submissions and preserves Plan when saving the Home ceiling", () =>
  Effect.gen(function* () {
    const config = yield* makeConfig;
    const opened: ProviderAdapter.ProviderAdapterOpenSessionInput[] = [];
    const turns: McpToolkitSupport.ScriptedStartedTurn[] = [];
    const runtime = codeyFixture(config, turns, [], {
      strictV3: true,
      strictV4: () => true,
      opened,
    });
    yield* Effect.gen(function* () {
      const bots = yield* getBots;
      const host = yield* (yield* ServerEnvironment.ServerEnvironmentIdentity).getEnvironmentId;
      const threads = yield* ThreadManagementService.ThreadManagementService;
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
      const bridge = yield* BotBridge.BotExecutionBridge;
      const {
        bot,
        chats: [home],
      } = yield* bots.create({
        ...botInput(host),
        defaultModelSelection: codeyModel,
        permissionCeiling: "full-access",
      });
      const threadId = home!.threadId;
      const target = { botId: bot.id, chatId: home!.id };
      const currentBot = bots.get({ botId: bot.id }).pipe(Effect.map(({ bot }) => bot));
      const grant = yield* bots.grantHostAccess({
        botId: bot.id,
        expectedUpdatedAt: bot.updatedAt,
        confirmed: true,
      });
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const attachmentId = ChatAttachmentId.make(createPendingAttachmentId(".txt"));
      yield* fs.writeFileString(path.join(config.attachmentsDir, `${attachmentId}.txt`), "abc");
      const copy = vi.fn(fs.copyFile);
      const extract = vi.fn(() => Effect.undefined);
      const send = (
        id: string,
        expectedAccessScopeEpoch: number,
        expectedInteractionMode: "plan" | "default",
        withUpload = false,
      ) =>
        ThreadMessageIntake.dispatchCommand(
          Object.assign(nativeMessage(threadId, id), {
            expectedAccessScopeEpoch,
            expectedInteractionMode,
            ...(withUpload
              ? {
                  attachments: [
                    {
                      type: "file" as const,
                      id: attachmentId,
                      name: "notes.txt",
                      mimeType: "text/plain",
                      sizeBytes: 3,
                    },
                  ],
                }
              : {}),
          }),
          { managesProviders: true },
        ).pipe(
          Effect.provideService(FileSystem.FileSystem, { ...fs, copyFile: copy }),
          Effect.provideService(DocumentText.DocumentText, { ensure: extract }),
        );
      const noAdmission = (id: string, submission: ReturnType<typeof send>) =>
        Effect.gen(function* () {
          expect(yield* submission.pipe(Effect.flip)).toMatchObject({
            _tag: "OrchestratorCommandRejectedError",
            cause: { code: "conflict", homeAuthorizationChanged: true },
          });
          expect(yield* threads.hasReceipt(CommandId.make(id))).toBe(false);
          yield* worker.drain();
          const records = yield* orchestrator.getThreadRecords(threadId, ["messages", "runs"]);
          expect(records.messages).toEqual([]);
          expect(records.runs).toEqual([]);
          expect(opened).toEqual([]);
          expect(copy).not.toHaveBeenCalled();
          expect(extract).not.toHaveBeenCalled();
        });
      yield* noAdmission(
        "workspace-stale",
        send("workspace-stale", bot.accessScopeEpoch, "default", true),
      );
      yield* bots.setChatInteractionMode({ ...target, interactionMode: "plan" });
      const plan = yield* currentBot;
      const planPermissionEpoch = yield* bridge.permissionEpoch(threadId);
      const unchanged = yield* bots.migrateChatRuntime({
        ...target,
        permissionCeiling: "full-access",
      });
      expect(unchanged.updatedAt).toBe(home!.updatedAt);
      expect(yield* bridge.permissionEpoch(threadId)).toBe(planPermissionEpoch);
      expect(yield* currentBot).toMatchObject({
        accessScope: "host",
        accessScopeEpoch: plan.accessScopeEpoch,
        effectiveAccessScope: "plan_workspace_readonly",
      });
      yield* bots.migrateChatRuntime({ ...target, permissionCeiling: "approval-required" });
      expect((yield* threads.getThreadShell(threadId))?.interactionMode).toBe("plan");
      expect(yield* currentBot).toMatchObject({
        accessScope: "workspace",
        accessScopeEpoch: plan.accessScopeEpoch + 1,
        effectiveAccessScope: "plan_workspace_readonly",
      });
      expect(yield* bridge.permissionEpoch(threadId)).toBe(planPermissionEpoch + 1);
      yield* bots.setChatInteractionMode({ ...target, interactionMode: "default" });
      const execution = yield* currentBot;
      yield* noAdmission(
        "plan-stale",
        send("plan-stale", execution.accessScopeEpoch, "plan", true),
      );
      const job = yield* bots.createChat({ botId: bot.id, title: "Non-Home" });
      expect(
        yield* threads
          .dispatch(
            Object.assign(nativeMessage(job.threadId, "non-home-expectation"), {
              expectedInteractionMode: "default" as const,
            }),
          )
          .pipe(Effect.flip),
      ).toMatchObject({
        cause: { code: "invalid_input" },
      });
      yield* send("current-home", execution.accessScopeEpoch, "default", true);
      expect(copy).toHaveBeenCalledTimes(1);
      expect(extract).toHaveBeenCalledTimes(1);
      expect(yield* threads.hasReceipt(CommandId.make("current-home"))).toBe(true);
      yield* worker.drain();
      expect(turns).toHaveLength(1);
      expect(opened[0]?.botPolicy).toMatchObject({ effectiveAccessScope: "workspace" });
      expect(grant.accessScopeEpoch).toBeGreaterThan(bot.accessScopeEpoch);
    }).pipe(Effect.provide(runtime.layer));
  }).pipe(Effect.provide(node)),
);

it.effect("cannot republish a loaded native thread after a permission boundary clears it", () =>
  Effect.gen(function* () {
    const config = yield* makeConfig;
    const loaded = yield* Deferred.make<OrchestrationV2ProviderThread>();
    const releaseLoad = yield* Deferred.make<void>();
    const turns: McpToolkitSupport.ScriptedStartedTurn[] = [];
    const runtime = codeyFixture(config, turns, [], {
      strictV3: true,
      strictV4: () => true,
      afterNativeThreadLoad: (thread) =>
        Deferred.succeed(loaded, thread).pipe(Effect.andThen(Deferred.await(releaseLoad))),
    });
    yield* Effect.gen(function* () {
      const bots = yield* getBots;
      const host = yield* (yield* ServerEnvironment.ServerEnvironmentIdentity).getEnvironmentId;
      const threads = yield* ThreadManagementService.ThreadManagementService;
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const sink = yield* EventSink.EventSinkV2;
      const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
      const {
        bot,
        chats: [home],
      } = yield* bots.create({
        ...botInput(host),
        defaultModelSelection: codeyModel,
        permissionCeiling: "full-access",
      });
      const granted = yield* bots.grantHostAccess({
        botId: bot.id,
        expectedUpdatedAt: bot.updatedAt,
        confirmed: true,
      });
      const threadId = home!.threadId;
      const readProviderThreads = orchestrator.getThreadRecords(threadId, ["providerThreads"]);
      yield* threads.dispatch(nativeMessage(threadId, "load-before-revoke"));
      const drain = yield* worker.drain().pipe(Effect.forkScoped);
      const oldNative = (yield* Deferred.await(loaded)).nativeThreadRef;
      expect(oldNative).not.toBeNull();
      const [providerThread] = (yield* readProviderThreads).providerThreads;
      const at = yield* DateTime.now;
      yield* sink.write({
        events: [
          {
            id: EventId.make("old-native-before-revoke"),
            type: "provider-thread.updated",
            threadId,
            occurredAt: at,
            driver: providerThread!.driver,
            providerInstanceId: providerThread!.providerInstanceId,
            payload: { ...providerThread!, nativeThreadRef: oldNative, updatedAt: at },
          },
        ],
      });
      yield* bots.revokeHostAccess({ botId: bot.id, expectedUpdatedAt: granted.updatedAt });
      expect((yield* readProviderThreads).providerThreads).toMatchObject([
        { nativeThreadRef: null },
      ]);
      yield* Deferred.succeed(releaseLoad, undefined);
      yield* Fiber.join(drain);
      expect((yield* readProviderThreads).providerThreads).toMatchObject([
        { nativeThreadRef: null },
      ]);
      expect(turns).toHaveLength(0);
    }).pipe(Effect.provide(runtime.layer));
  }).pipe(Effect.provide(node)),
);

it.effect(
  "keeps a workspace downgrade fenced until this server confirms child and group exit",
  () =>
    Effect.gen(function* () {
      const config = yield* makeConfig;
      const pgid = 926_463;
      let childExited = false;
      let groupExited = false;
      const kill = process.kill.bind(process);
      using _probe = vi.spyOn(process, "kill").mockImplementation((pid, signal) => {
        if (pid !== -pgid) return kill(pid, signal);
        expect(signal).toBe(0);
        if (!groupExited) return true;
        throw Object.assign(new Error("No such group"), { code: "ESRCH" });
      });
      const runtime = codeyFixture(config, [], [], {
        strictV3: true,
        journalProcess: () => ({
          pgid,
          exitProof: Effect.sync(() => {
            if (!childExited || !detachedAcpGroupExited(pgid))
              throw new Error("Exit not confirmed");
          }),
        }),
      });
      yield* Effect.gen(function* () {
        const bots = yield* getBots;
        const bridge = yield* BotBridge.BotExecutionBridge;
        const manager = yield* ProviderSessionManager.ProviderSessionManagerV2;
        const projects = yield* ProjectStore.ProjectStoreV2;
        const host = yield* (yield* ServerEnvironment.ServerEnvironmentIdentity).getEnvironmentId;
        const {
          bot,
          chats: [home],
        } = yield* bots.create({
          ...botInput(host),
          defaultModelSelection: codeyModel,
          permissionCeiling: "full-access",
        });
        const threadId = home!.threadId;
        const { workspaceRoot: cwd } = Option.getOrThrow(yield* projects.get(home!.projectId!));
        yield* manager.open({
          threadId,
          providerSessionId: ProviderSessionId.make("codey-workspace-teardown-retry"),
          modelSelection: BotBridge.toModelSelection(codeyModel),
          runtimePolicy: { cwd, runtimeMode: "full-access", interactionMode: "default" },
        });
        const downgrade = Effect.gen(function* () {
          const { bot: current } = yield* bots.get({ botId: bot.id });
          return yield* bots.update({
            botId: bot.id,
            expectedUpdatedAt: current.updatedAt,
            permissionCeiling: "approval-required",
          });
        });
        const blocked = { reason: "host_access_teardown_unconfirmed" };
        const journal = yield* bridge.codeyProcess(threadId);
        expect(journal).toMatchObject({ pgid });
        expect(yield* downgrade.pipe(Effect.flip)).toMatchObject(blocked);
        groupExited = true;
        expect(detachedAcpGroupExited(pgid)).toBe(true);
        expect(yield* downgrade.pipe(Effect.flip)).toMatchObject(blocked);
        expect(yield* bridge.permissionEpoch(threadId).pipe(Effect.flip)).toMatchObject(blocked);
        expect(yield* bridge.codeyProcess(threadId)).toEqual(journal);
        childExited = true;
        yield* downgrade;
        expect(yield* bridge.permissionEpoch(threadId)).toBeGreaterThan(0);
        expect(yield* bridge.codeyProcess(threadId)).toBeUndefined();
      }).pipe(Effect.provide(runtime.layer));
    }).pipe(Effect.provide(node)),
);

it.effect.each(["host", "workspace"] as const)(
  "keeps the first %s downgrade fenced after restart until the recorded Codey group exits",
  (scope) =>
    Effect.gen(function* () {
      const config = yield* makeConfig;
      const pgid = 926_462;
      const providers = { strictV3: true, strictV4: () => true };
      const { bot, threadId } = yield* Effect.gen(function* () {
        const bots = yield* getBots;
        const host = yield* (yield* ServerEnvironment.ServerEnvironmentIdentity).getEnvironmentId;
        const manager = yield* ProviderSessionManager.ProviderSessionManagerV2;
        const projects = yield* ProjectStore.ProjectStoreV2;
        const bridge = yield* BotBridge.BotExecutionBridge;
        const {
          bot,
          chats: [home],
        } = yield* bots.create({
          ...botInput(host),
          defaultModelSelection: codeyModel,
          permissionCeiling: "full-access",
        });
        const next =
          scope === "host"
            ? yield* bots.grantHostAccess({
                botId: bot.id,
                expectedUpdatedAt: bot.updatedAt,
                confirmed: true,
              })
            : bot;
        const threadId = home!.threadId;
        const { workspaceRoot: cwd } = Option.getOrThrow(yield* projects.get(home!.projectId!));
        yield* manager.open({
          threadId,
          providerSessionId: ProviderSessionId.make("codey-before-server-restart"),
          modelSelection: BotBridge.toModelSelection(codeyModel),
          runtimePolicy: { cwd, runtimeMode: "full-access", interactionMode: "default" },
        });
        expect(yield* bridge.codeyProcess(threadId)).toMatchObject({ pgid });
        return { bot: next, threadId };
      }).pipe(
        Effect.provide(
          codeyFixture(config, [], [], { ...providers, journalProcess: () => ({ pgid }) }).layer,
        ),
      );
      const kill = process.kill.bind(process);
      let alive = true;
      using probe = vi.spyOn(process, "kill").mockImplementation((pid, signal) => {
        if (pid !== -pgid) return kill(pid, signal);
        expect(signal).toBe(0);
        if (alive) return true;
        throw Object.assign(new Error("No such group"), { code: "ESRCH" });
      });
      yield* Effect.gen(function* () {
        const bots = yield* getBots;
        const bridge = yield* BotBridge.BotExecutionBridge;
        const manager = yield* ProviderSessionManager.ProviderSessionManagerV2;
        expect(yield* manager.isLive(ProviderSessionId.make("codey-before-server-restart"))).toBe(
          false,
        );
        const downgrade = (expectedUpdatedAt: string) =>
          scope === "host"
            ? bots.revokeHostAccess({ botId: bot.id, expectedUpdatedAt }).pipe(Effect.asVoid)
            : bots
                .update({
                  botId: bot.id,
                  expectedUpdatedAt,
                  permissionCeiling: "approval-required",
                })
                .pipe(Effect.asVoid);
        expect(yield* downgrade(bot.updatedAt).pipe(Effect.flip)).toMatchObject({
          reason: "host_access_teardown_unconfirmed",
        });
        expect(yield* bridge.permissionEpoch(threadId).pipe(Effect.flip)).toMatchObject({
          reason: "host_access_teardown_unconfirmed",
        });
        expect(yield* bridge.codeyProcess(threadId)).toMatchObject({ pgid });
        const pending = (yield* bots.get({ botId: bot.id })).bot;
        expect(yield* downgrade(pending.updatedAt).pipe(Effect.flip)).toMatchObject({
          reason: "host_access_teardown_unconfirmed",
        });
        alive = false;
        yield* downgrade((yield* bots.get({ botId: bot.id })).bot.updatedAt);
        expect(yield* bridge.permissionEpoch(threadId)).toBeGreaterThan(0);
        expect(yield* bridge.codeyProcess(threadId)).toBeUndefined();
        expect(probe).toHaveBeenCalledWith(-pgid, 0);
      }).pipe(Effect.provide(codeyFixture(config, [], [], providers).layer));
    }).pipe(Effect.provide(node)),
);

it.effect.each(["completion", "offline revoke", "pause", "delayed pause", "deadline"] as const)(
  "binds Job Host Access to the confirmed root only and fences it on %s",
  (ending) =>
    Effect.gen(function* () {
      const config = yield* makeConfig;
      const turns: McpToolkitSupport.ScriptedStartedTurn[] = [];
      const opened: ProviderAdapter.ProviderAdapterOpenSessionInput[] = [];
      let v4 = true;
      let probes = 0;
      let exited =
        ending !== "offline revoke" && ending !== "deadline" && ending !== "delayed pause";
      let exitProbeError: "EPERM" | "ESRCH" = "EPERM";
      const hostPgid = 926_681;
      const kill = process.kill.bind(process);
      using probe = vi.spyOn(process, "kill").mockImplementation((pid, signal) => {
        if (ending !== "delayed pause" || pid !== -hostPgid) return kill(pid, signal);
        expect(signal).toBe(0);
        throw Object.assign(new Error("Group probe failed"), { code: exitProbeError });
      });
      let probeGate: Effect.Effect<void> | undefined;
      let deadlineThread: ThreadId | undefined;
      let unrelatedThread: ThreadId | undefined;
      const deadlineClosed = yield* Deferred.make<void>();
      const unrelatedClosing = yield* Deferred.make<void>();
      const unblockDrain = yield* Deferred.make<void>();
      const runtime = codeyFixture(config, turns, [], {
        opened,
        strictV3: true,
        strictV4: () => v4,
        beforeCapabilityProbe: Effect.suspend(() => {
          const wait = probeGate;
          probeGate = undefined;
          return wait ?? Effect.void;
        }),
        onSessionClose: (threadId) =>
          threadId === deadlineThread
            ? Deferred.succeed(deadlineClosed, undefined).pipe(Effect.asVoid)
            : threadId === unrelatedThread
              ? Deferred.succeed(unrelatedClosing, undefined).pipe(
                  Effect.andThen(Deferred.await(unblockDrain)),
                )
              : Effect.void,
        onCapabilityProbe: () => {
          probes++;
        },
        journalProcess: ({ botPolicy }) =>
          !botPolicy ||
          !("effectiveAccessScope" in botPolicy) ||
          botPolicy.effectiveAccessScope !== "host"
            ? undefined
            : {
                pgid: hostPgid,
                exitProof: Effect.suspend(() => {
                  const groupExited =
                    ending !== "delayed pause" || detachedAcpGroupExited(hostPgid);
                  return exited && groupExited ? Effect.void : Effect.die("No exit proof");
                }),
              },
      });
      yield* Effect.gen(function* () {
        const bots = yield* getBots;
        const host = yield* (yield* ServerEnvironment.ServerEnvironmentIdentity).getEnvironmentId;
        const threads = yield* ThreadManagementService.ThreadManagementService;
        const bridge = yield* BotBridge.BotExecutionBridge;
        const mcp = yield* McpProviderSessions.McpProviderSessions;
        const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
        const client = yield* RpcTest.makeClient(Y3BotsRpcGroup);
        const sql = yield* SqlClient.SqlClient;
        const {
          bot,
          chats: [home],
        } = yield* bots.create({
          ...botInput(host),
          defaultModelSelection: codeyModel,
          permissionCeiling: "full-access",
        });
        const job = yield* bots.createChat({
          botId: bot.id,
          title: "Device audit",
          permissionCeiling: "full-access",
        });
        const narrow = yield* bots.createChat({
          botId: bot.id,
          title: "Sandbox only",
          permissionCeiling: "approval-required",
        });
        const target = { botId: bot.id, chatId: job.id };
        const homeThread = home!.threadId;
        const getJob = () =>
          client[rpc.get]({ botId: bot.id }).pipe(
            Effect.map(({ jobSessions }) => jobSessions!.find(({ chatId }) => chatId === job.id)!),
          );
        const request = {
          chatId: job.id,
          idempotencyKey: BotClientRequestId.make("task-host"),
          reason: "Inventory attached development devices",
          taskPrompt:
            "Inventory attached devices; do not modify them. " +
            "Verification context. ".repeat(30).trim(),
        };
        const caller = (threadId: ThreadId) =>
          mcp.read(threadId).pipe(
            Effect.map((credential) => ({
              threadId,
              providerSessionId: credential!.providerSessionId,
              providerInstanceId: codeyModel.providerInstanceId,
            })),
          );
        const confirm = (
          grant: { requestId: string; scopeEpoch: number; expectedJobGeneration: number },
          updatedAt: string,
          chatId = job.id,
        ) => ({
          botId: bot.id,
          chatId,
          requestId: grant.requestId,
          expectedScopeEpoch: grant.scopeEpoch,
          expectedJobGeneration: grant.expectedJobGeneration,
          expectedUpdatedAt: updatedAt,
        });
        yield* bots.grantHostAccess({
          botId: bot.id,
          confirmed: true,
          expectedUpdatedAt: bot.updatedAt,
        });
        yield* threads.dispatch(nativeMessage(homeThread, "task-request"));
        yield* worker.drain();
        const liveHome = yield* caller(homeThread);
        const detail = yield* bots.get({ botId: bot.id });
        expect(detail.homePermissions).toEqual({
          botPermissionCeiling: "full-access",
          chatPermissionCeiling: "full-access",
          effectiveExecutionPermission: "full-access",
          interactionMode: "default",
          effectiveAccessScope: "host",
        });
        expect((yield* getJob()).permissions).toMatchObject({
          effectiveAccessScope: "workspace",
          chatPermissionCeiling: "full-access",
        });
        yield* expectCode(
          bots.requestJobHostAccess({ ...liveHome, subagent: true }, request),
          "forbidden",
        );
        const narrowRequest = yield* bots.requestJobHostAccess(liveHome, {
          ...request,
          chatId: narrow.id,
        });
        const narrowSummary = (yield* bots.get({ botId: bot.id })).jobSessions!.find(
          ({ chatId }) => chatId === narrow.id,
        )!;
        expect(
          yield* client[rpc.confirmJobHostAccess](
            confirm(narrowRequest, narrowSummary.updatedAt, narrow.id),
          ).pipe(Effect.flip),
        ).toMatchObject({ reason: "full_access_required" });
        const denied = yield* client[rpc.denyJobHostAccess]({
          botId: bot.id,
          chatId: narrow.id,
          requestId: narrowRequest.requestId,
        });
        expect(denied).toMatchObject({ state: "closed", closeReason: "denied" });
        expect(denied).not.toHaveProperty("taskPrompt");
        expect(denied).not.toHaveProperty("intentSummary");
        expect(
          yield* sql`SELECT task_prompt FROM y3_bot_job_host_grants WHERE request_id = ${narrowRequest.requestId}`,
        ).toEqual([{ task_prompt: "" }]);
        if (ending === "completion") {
          const old = yield* bots.requestJobHostAccess(liveHome, {
            ...request,
            idempotencyKey: BotClientRequestId.make("expiring"),
          });
          yield* sql`UPDATE y3_bot_job_host_grants SET expires_at = requested_at WHERE request_id = ${old.requestId}`;
          yield* expectCode(
            client[rpc.confirmJobHostAccess](confirm(old, (yield* getJob()).updatedAt)),
            "conflict",
          );
          yield* runtime.tick;
          expect((yield* getJob()).activeHostGrant).toBeNull();
          const plan = (interactionMode: "plan" | "default") =>
            threads
              .dispatch({
                type: "thread.interaction-mode.set",
                commandId: CommandId.make(`job-mode-${interactionMode}`),
                threadId: job.threadId,
                interactionMode,
              })
              .pipe(Effect.provideService(BotBridge.BotDispatch, true));
          const beforePlan = yield* bots.requestJobHostAccess(liveHome, {
            ...request,
            idempotencyKey: BotClientRequestId.make("before-plan"),
          });
          yield* plan("plan");
          yield* expectCode(
            client[rpc.confirmJobHostAccess](confirm(beforePlan, (yield* getJob()).updatedAt)),
            "conflict",
          );
          yield* expectCode(bots.requestJobHostAccess(liveHome, request), "forbidden");
          yield* runtime.tick;
          yield* plan("default");
        }
        for (const taskPrompt of [
          "Use -----BEGIN OPENSSH PRIVATE KEY-----",
          "Use Authorization: Bearer fake-credential-for-testing",
          "Use sk-example-only-1234",
          "Use ghp_example_only_1234",
          "Use API_KEY=example_only_1234",
        ]) {
          const error = yield* bots
            .requestJobHostAccess(liveHome, { ...request, taskPrompt })
            .pipe(Effect.flip);
          expect(error).toMatchObject({
            code: "invalid_input",
            detail: expect.stringContaining("Reference secrets"),
          });
          expect(error.detail).not.toContain(taskPrompt);
        }
        const invoke = coordinatorTool(yield* McpServer.McpServer, host, liveHome);
        const created = yield* invoke("y3_bot_request_task_host_access", request);
        const replayed = yield* invoke("y3_bot_request_task_host_access", request);
        const prior = yield* getJob();
        const pending = prior.activeHostGrant!;
        for (const { structuredContent } of [created, replayed]) {
          expect(structuredContent).toMatchObject({
            requestId: pending.requestId,
            state: "requested",
            teardownUnconfirmed: false,
          });
          expect(structuredContent).not.toHaveProperty("taskPrompt");
          expect(structuredContent).not.toHaveProperty("intentSummary");
          expect(structuredContent).not.toHaveProperty("server_boot_id");
        }
        expect(replayed.structuredContent).toEqual(created.structuredContent);
        expect(pending).toMatchObject({
          taskPrompt: request.taskPrompt,
          intentSummary: request.taskPrompt.slice(0, 500).trimEnd(),
        });
        yield* expectCode(
          bots.requestJobHostAccess(liveHome, { ...request, taskPrompt: "Different task" }),
          "conflict",
        );
        yield* expectCode(
          bots.requestJobHostAccess(liveHome, {
            ...request,
            idempotencyKey: BotClientRequestId.make("second-pending"),
          }),
          "conflict",
        );
        const readOnly = yield* Effect.gen(function* () {
          const reader = yield* RpcTest.makeClient(Y3BotsRpcGroup);
          return yield* reader[rpc.get]({ botId: bot.id });
        }).pipe(Effect.provide(BotRpc.layer(avatarSession, [AuthOrchestrationReadScope])));
        const visible = readOnly.jobSessions?.find(
          ({ chatId }) => chatId === job.id,
        )?.activeHostGrant;
        expect(visible).toMatchObject({ requestId: pending.requestId, state: "requested" });
        expect(visible).not.toHaveProperty("taskPrompt");
        expect(visible).not.toHaveProperty("intentSummary");
        expect(turns.some(({ turn }) => turn.threadId === job.threadId)).toBe(false);
        const confirmInput = confirm(pending, prior.updatedAt);
        if (ending === "completion") {
          const probing = yield* Deferred.make<void>();
          const releaseProbe = yield* Deferred.make<void>();
          probeGate = Deferred.succeed(probing, undefined).pipe(
            Effect.andThen(Deferred.await(releaseProbe)),
          );
          const confirmation = yield* client[rpc.confirmJobHostAccess](confirmInput).pipe(
            Effect.result,
            Effect.forkScoped,
          );
          yield* Deferred.await(probing);
          yield* TestClock.adjust("1 millis");
          yield* threads.dispatch(nativeMessage(job.threadId, "completed-during-host-probe"));
          yield* worker.drain();
          const turn = turns.findLast(({ turn }) => turn.threadId === job.threadId)!;
          yield* finishTurn(turn, "Changed while probing");
          yield* waitFor(
            job.threadId,
            0,
            (event) =>
              event.type === "run.updated" &&
              event.payload.id === turn.turn.runId &&
              event.payload.completedAt !== null,
          );
          yield* worker.drain();
          yield* Deferred.succeed(releaseProbe, undefined);
          expect(yield* Fiber.join(confirmation)).toMatchObject({
            _tag: "Failure",
            failure: { code: "conflict" },
          });
        }
        const currentConfirmInput = confirm(pending, (yield* getJob()).updatedAt);
        yield* expectCode(
          client[rpc.confirmJobHostAccess]({ ...confirmInput, expectedScopeEpoch: 24 }),
          "conflict",
        );
        yield* expectCode(
          client[rpc.confirmJobHostAccess]({ ...confirmInput, expectedJobGeneration: 24 }),
          "conflict",
        );
        yield* expectCode(
          client[rpc.confirmJobHostAccess]({
            ...confirmInput,
            expectedUpdatedAt: "2000-01-01T00:00:00.000Z",
          }),
          "conflict",
        );
        v4 = false;
        expect(
          yield* client[rpc.confirmJobHostAccess](currentConfirmInput).pipe(Effect.flip),
        ).toMatchObject({ reason: "host_access_unsupported" });
        v4 = true;
        if (ending === "deadline") {
          const soon = DateTime.formatIso(DateTime.addDuration(yield* DateTime.now, "5 seconds"));
          yield* sql`UPDATE y3_bot_job_host_grants SET expires_at = ${soon} WHERE request_id = ${pending.requestId}`;
        }
        const grant = yield* client[rpc.confirmJobHostAccess](currentConfirmInput);
        expect(grant).toMatchObject({ state: "granted", scopeEpoch: pending.scopeEpoch + 1 });
        expect(grant).not.toHaveProperty("taskPrompt");
        expect(grant).not.toHaveProperty("intentSummary");
        expect(
          yield* sql`SELECT task_prompt FROM y3_bot_job_host_grants WHERE request_id = ${grant.requestId}`,
        ).toEqual([{ task_prompt: "" }]);
        yield* worker.drain();
        const hostTurn = turns.findLast(({ turn }) => turn.threadId === job.threadId)!;
        expect(hostTurn.turn.runId).toBe(grant.targetRunId);
        expect(hostTurn.turn.message.text).toContain(request.taskPrompt);
        expect(opened.findLast(({ threadId }) => threadId === job.threadId)).toMatchObject({
          botPolicy: { strictProtocol: 4, ceiling: "full-access", effectiveAccessScope: "host" },
        });
        expect((yield* getJob()).permissions).toEqual({
          botPermissionCeiling: "full-access",
          chatPermissionCeiling: "full-access",
          effectiveExecutionPermission: "full-access",
          interactionMode: "default",
          effectiveAccessScope: "host",
        });
        expect(
          yield* threads.dispatch(nativeMessage(job.threadId, "not-bound")).pipe(Effect.result),
        ).toMatchObject({ _tag: "Failure" });
        if (ending === "deadline") {
          deadlineThread = job.threadId;
          const outbox = yield* EffectOutbox.EffectOutboxV2;
          const providerSessionId = hostTurn.turn.providerThread.providerSessionId!;
          const response = {
            id: "host-expiry-unsettled-response",
            commandId: CommandId.make("host-expiry-unsettled-response"),
            threadId: job.threadId,
            request: {
              type: "runtime-request.respond" as const,
              requestId: RuntimeRequestId.make("host-expiry-user-input"),
              providerSessionId,
              answers: { choice: "answer that must be retired" },
              botAuthority: (yield* bridge.runtimeResponseAuthority(job.threadId))!,
            },
          };
          const other = yield* bots.createChat({
            botId: bot.id,
            title: "An unrelated Job",
            permissionCeiling: "full-access",
          });
          yield* threads.dispatch(nativeMessage(other.threadId, "unrelated-before-drain"));
          yield* worker.drain();
          unrelatedThread = other.threadId;
          yield* EffectWorker.runDaemonWithOptions().pipe(Effect.forkScoped);
          const blocked = yield* bots
            .pauseJob({ botId: bot.id, chatId: other.id })
            .pipe(Effect.forkScoped);
          expect(
            yield* Effect.raceFirst(Deferred.await(unrelatedClosing), Fiber.join(blocked)),
          ).toBeUndefined();
          const position = yield* (yield* EventSink.EventSinkV2).latestSequence({
            threadId: job.threadId,
          });
          yield* sql.withTransaction(
            outbox
              .enqueue([response])
              .pipe(
                Effect.andThen(
                  sql`UPDATE orchestration_v2_effect_outbox SET available_at = '2099-01-01T00:00:00.000Z' WHERE effect_id = ${response.id}`,
                ),
              ),
          );
          expect(Option.getOrThrow(yield* outbox.get(response.id)).status).toBe("pending");
          yield* TestClock.adjust("5 seconds");
          yield* Deferred.await(deadlineClosed);
          expect(Option.getOrThrow(yield* outbox.get(response.id))).toMatchObject({
            status: "cancelled",
            lastError: "Job execution authority changed",
          });
          expect(
            yield* sql`SELECT state, close_reason, teardown_unconfirmed FROM y3_bot_job_host_grants WHERE request_id = ${grant.requestId}`,
          ).toEqual([{ state: "revoking", close_reason: "expired", teardown_unconfirmed: 1 }]);
          expect(yield* bridge.permissionEpoch(job.threadId).pipe(Effect.flip)).toMatchObject({
            reason: "host_access_teardown_unconfirmed",
          });
          expect(yield* mcp.read(job.threadId)).toBeUndefined();
          yield* waitFor(
            job.threadId,
            position,
            (event) =>
              event.type === "provider-thread.updated" && event.payload.nativeThreadRef === null,
          );
          yield* Deferred.succeed(unblockDrain, undefined);
          expect(yield* Fiber.join(blocked)).toMatchObject({ controlState: "paused" });
          exited = true;
          expect(yield* bots.revokeJobHostAccess(target)).toMatchObject({
            state: "closed",
            closeReason: "expired",
          });
          return;
        }
        if (ending === "completion") {
          yield* finishTurn(hostTurn, "Done");
          yield* waitFor(
            job.threadId,
            0,
            (event) =>
              event.type === "run.updated" &&
              event.payload.id === hostTurn.turn.runId &&
              event.payload.status === "completed",
          );
          yield* runtime.tick;
          expect((yield* getJob()).activeHostGrant).toBeNull();
        } else if (ending === "pause" || ending === "delayed pause") {
          const paused = yield* Effect.forkScoped(bots.pauseJob(target));
          yield* waitFor(
            job.threadId,
            0,
            (event) =>
              event.type === "run.updated" &&
              event.payload.id === hostTurn.turn.runId &&
              event.payload.completedAt !== null,
          );
          yield* worker.drain();
          const pausedJob = yield* Fiber.join(paused);
          if (ending === "delayed pause") {
            const pending = {
              controlState: "paused",
              drainPending: true,
              activeHostGrant: {
                state: "revoking",
                closeReason: "cancelled",
                teardownUnconfirmed: true,
              },
            };
            expect(pausedJob).toMatchObject(pending);
            yield* runtime.tick;
            expect(probe).toHaveBeenCalledWith(-hostPgid, 0);
            expect(yield* getJob()).toMatchObject(pending);
            exitProbeError = "ESRCH";
            yield* runtime.tick;
            expect(yield* getJob()).toMatchObject(pending);
            exited = true;
            yield* runtime.tick;
            expect(yield* getJob()).toMatchObject({
              controlState: "paused",
              drainPending: false,
              activeHostGrant: null,
            });
            expect(
              yield* sql`SELECT state, close_reason FROM y3_bot_job_host_grants WHERE request_id = ${grant.requestId}`,
            ).toEqual([{ state: "closed", close_reason: "cancelled" }]);
          } else {
            expect(pausedJob).toMatchObject({ controlState: "paused", activeHostGrant: null });
          }
          return;
        } else {
          v4 = false;
          const priorProbes = probes;
          expect(
            yield* client[rpc.revokeJobHostAccess]({ ...target, requestId: grant.requestId }),
          ).toMatchObject({ state: "revoking", teardownUnconfirmed: true });
          expect(probes).toBe(priorProbes);
          expect(yield* bridge.permissionEpoch(job.threadId).pipe(Effect.flip)).toMatchObject({
            reason: "host_access_teardown_unconfirmed",
          });
          expect((yield* getJob()).permissions.effectiveAccessScope).toBe("revoking");
          exited = true;
          expect(yield* client[rpc.revokeJobHostAccess](target)).toMatchObject({
            state: "closed",
            closeReason: "revoked",
            teardownUnconfirmed: false,
          });
          expect(yield* bridge.codeyProcess(job.threadId)).toBeUndefined();
          v4 = true;
        }
        expect(
          yield* sql`SELECT state, task_prompt FROM y3_bot_job_host_grants WHERE request_id = ${grant.requestId}`,
        ).toEqual([{ state: "closed", task_prompt: "" }]);
        yield* worker.drain();
        yield* threads.dispatch(nativeMessage(job.threadId, "ordinary-followup"));
        yield* worker.drain();
        expect(opened.findLast(({ threadId }) => threadId === job.threadId)).toMatchObject({
          botPolicy: { effectiveAccessScope: "workspace" },
        });
        expect(
          opened.filter(
            ({ threadId, botPolicy }) =>
              threadId === job.threadId &&
              botPolicy &&
              "effectiveAccessScope" in botPolicy &&
              botPolicy.effectiveAccessScope === "host",
          ),
        ).toHaveLength(1);
      }).pipe(Effect.provide(withCoordinatorTools(runtime)));
    }).pipe(Effect.provide(node)),
);

it.effect.each([
  ["start", "current"],
  ["start", "generation"],
  ["start", "epoch"],
  ["steer", "current"],
  ["steer", "generation"],
  ["steer", "epoch"],
] as const)("fences message-backed Job answers before provider %s (%s)", ([delivery, fence]) =>
  Effect.gen(function* () {
    const config = yield* makeConfig;
    const turns: McpToolkitSupport.ScriptedStartedTurn[] = [];
    const steered: MessageId[] = [];
    const base = scripted(0, config.baseDir, turns);
    const runtime = harness(config, {
      adapters: [
        {
          ...base,
          openSession: (input) =>
            base.openSession(input).pipe(
              Effect.map((session) => ({
                ...session,
                providerSession: {
                  ...session.providerSession,
                  capabilities: {
                    ...session.providerSession.capabilities,
                    turns: {
                      ...session.providerSession.capabilities.turns,
                      supportsActiveSteering: delivery === "steer",
                    },
                  },
                },
                steerTurn: ({ message }) =>
                  Effect.sync(() => {
                    steered.push(message.messageId);
                  }),
              })),
            ),
        },
      ],
    });
    yield* Effect.gen(function* () {
      const bots = yield* getBots;
      const host = yield* (yield* ServerEnvironment.ServerEnvironmentIdentity).getEnvironmentId;
      const threads = yield* ThreadManagementService.ThreadManagementService;
      const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
      const store = yield* BotStore.BotStore.pipe(Effect.provide(BotStore.layer));
      const sql = yield* SqlClient.SqlClient;
      const { bot } = yield* bots.create(botInput(host));
      const job = yield* bots.createChat({ botId: bot.id, title: "Answer fence Job" });
      const threadId = job.threadId;
      if (delivery === "steer") {
        yield* threads.dispatch(nativeMessage(threadId, "active-job-turn"));
        yield* worker.drain();
        expect(turns).toHaveLength(1);
      }
      const now = yield* DateTime.now;
      const nodeId = NodeId.make("message-answer-question-node");
      const requestId = RuntimeRequestId.make("message-answer-question");
      const messageId = MessageId.make(`async-answer:${requestId}`);
      const sink = yield* EventSink.EventSinkV2;
      const question = { id: "choice", header: "Choice", question: "Continue?", options: [] };
      yield* sink.write({
        events: [
          {
            id: EventId.make("question-node-event"),
            type: "node.updated",
            threadId,
            nodeId,
            occurredAt: now,
            payload: {
              id: nodeId,
              threadId,
              runId: null,
              parentNodeId: null,
              rootNodeId: nodeId,
              kind: "user_input_request",
              status: "waiting",
              countsForRun: false,
              providerThreadId: null,
              providerTurnId: null,
              nativeItemRef: null,
              runtimeRequestId: requestId,
              checkpointScopeId: null,
              startedAt: now,
              completedAt: null,
            },
          },
          {
            id: EventId.make("question-request-event"),
            type: "runtime-request.updated",
            threadId,
            nodeId,
            occurredAt: now,
            payload: {
              id: requestId,
              nodeId,
              providerTurnId: null,
              nativeRequestRef: null,
              kind: "user_input",
              status: "pending",
              responseCapability: { type: "message" },
              createdAt: now,
              resolvedAt: null,
            },
          },
          {
            id: EventId.make("question-item-event"),
            type: "turn-item.updated",
            threadId,
            nodeId,
            occurredAt: now,
            payload: {
              id: TurnItemId.make("question-item"),
              type: "user_input_request",
              threadId,
              runId: null,
              nodeId,
              providerThreadId: null,
              providerTurnId: null,
              nativeItemRef: null,
              parentItemId: null,
              ordinal: 0,
              status: "waiting",
              title: null,
              startedAt: now,
              completedAt: null,
              updatedAt: now,
              requestId,
              responseMode: "message",
              questions: [question],
            },
          },
        ],
      });
      const commandId = CommandId.make("send-message-answer");
      yield* threads.dispatch(
        ThreadManagementService.withCreationProvenance(
          {
            type: "runtime-request.respond",
            commandId,
            threadId,
            requestId,
            answers: { choice: "Yes" },
          },
          { createdBy: "user", creationSource: "web" },
        ),
      );
      const outbox = yield* EffectOutbox.EffectOutboxV2;
      expect(
        (yield* outbox.listByCommandId(commandId)).map(({ request }) => request.type),
      ).toContain(`provider-turn.${delivery}`);
      if (fence === "generation") {
        yield* sql`UPDATE y3_bot_chats SET job_control_generation = job_control_generation + 1 WHERE id = ${job.id}`;
      } else if (fence === "epoch") {
        yield* store.advancePermissionEpoch(threadId, false);
      }
      yield* worker.drain();
      const delivered =
        delivery === "steer" ? steered : turns.map(({ turn }) => turn.message.messageId);
      expect(delivered.includes(messageId)).toBe(fence === "current");
    }).pipe(Effect.provide(runtime.layer));
  }).pipe(Effect.provide(node)),
);

it.effect.each(["already exited", "still alive", "still alive after archive"] as const)(
  "reconciles a persisted Job drain on restart with Codey groups %s",
  (outcome) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const rawConfig = yield* makeConfig;
      yield* fs.makeDirectory(rawConfig.worktreesDir, { recursive: true });
      const config = { ...rawConfig, worktreesDir: yield* fs.realPath(rawConfig.worktreesDir) };
      const checkout = yield* fs.makeTempDirectoryScoped({ prefix: "y3-job-drain-restart-" });
      const jobPgid = 926_683;
      const workerPgid = 926_684;
      const archive = outcome === "still alive after archive";
      const liveGroups = new Set(outcome === "already exited" ? [] : [jobPgid, workerPgid]);
      const turns: McpToolkitSupport.ScriptedStartedTurn[] = [];
      const runtime = harness(config, {
        adapters: [scripted(0, config.baseDir, turns), scripted(2, config.baseDir, turns)],
      });
      const snapshot = yield* Effect.gen(function* () {
        const bots = yield* getBots;
        const identity = yield* ServerEnvironment.ServerEnvironmentIdentity;
        const threads = yield* ThreadManagementService.ThreadManagementService;
        const effects = yield* EffectWorker.OrchestrationEffectWorkerV2;
        const tracker = yield* WorktreeSetupTracker.WorktreeSetupTracker;
        const bridge = yield* BotBridge.BotExecutionBridge;
        const sql = yield* SqlClient.SqlClient;
        const project = yield* initGitProject("job-drain-restart", checkout);
        const { bot } = yield* bots.create({
          ...botInput(yield* identity.getEnvironmentId),
          permissionCeiling: "approval-required",
          authorizedProjectIds: [project.id],
        });
        const job = yield* bots.createChat({
          botId: bot.id,
          title: "Interrupted Job drain",
          projectId: project.id,
        });
        yield* threads.dispatch(nativeMessage(job.threadId, "job-before-crash"));
        yield* effects.drain();
        const client = yield* RpcTest.makeClient(Y3BotsRpcGroup);
        const worker = yield* client[rpc.delegateWorker]({
          botId: bot.id,
          chatId: job.id,
          title: "Temporary Worker",
          prompt: "Inspect the workspace",
          modelSelection: models[2],
          clientRequestId: BotClientRequestId.make("drain-restart-worker"),
        });
        const workerThreadId = worker.workerThreadId!;
        yield* tracker.awaitWorkspaceRelease(workerThreadId);
        yield* effects.drain();
        const worktree = (yield* threads.getThreadShell(workerThreadId))!.worktreePath!;
        expect(yield* fs.exists(worktree)).toBe(true);
        yield* bridge.recordCodeyProcess(job.threadId, "prior-job", jobPgid);
        yield* bridge.recordCodeyProcess(workerThreadId, "prior-worker", workerPgid);
        // Simulate the crash cut after the durable execution fence but before process teardown.
        yield* sql`UPDATE y3_bot_chats SET status = ${archive ? "archived" : "active"},
          archived_at = ${archive ? job.updatedAt : null}, job_control = ${archive ? "open" : "paused"},
          job_control_generation = 1, job_drain_pending = 1 WHERE id = ${job.id}`;
        return {
          botId: bot.id,
          chatId: job.id,
          jobThreadId: job.threadId,
          workerThreadId,
          worktree,
        };
      }).pipe(Effect.provide(runtime.layer), Effect.scoped);

      const warnings = vi.fn();
      const logs = Logger.layer([
        Logger.make(({ message }) => {
          if (Array.isArray(message) && message[0] === "Bot Job teardown is not confirmed")
            warnings();
        }),
      ]);
      const kill = process.kill.bind(process);
      using probe = vi.spyOn(process, "kill").mockImplementation((pid, signal) => {
        const pgid = -pid;
        if (pgid !== jobPgid && pgid !== workerPgid) return kill(pid, signal);
        if (liveGroups.has(pgid)) return true;
        throw Object.assign(new Error("No such process group"), { code: "ESRCH" });
      });
      const activation = yield* Deferred.make<void>();
      const schedulerTicked = yield* Queue.unbounded<void>();
      const restarted = harness(config, {
        activation: Deferred.await(activation),
        schedulerTicked,
      });
      const nextSweep = TestClock.adjust("5 seconds").pipe(
        Effect.andThen(Queue.take(schedulerTicked)),
      );
      yield* Effect.gen(function* () {
        const bots = yield* getBots;
        const bridge = yield* BotBridge.BotExecutionBridge;
        const sql = yield* SqlClient.SqlClient;
        const recovery = yield* ProviderRuntimeRecoveryService.ProviderRuntimeRecoveryService;
        const jobRow = sql`SELECT job_drain_pending FROM y3_bot_chats WHERE id = ${snapshot.chatId}`;
        const jobStatus = bots
          .get({ botId: snapshot.botId })
          .pipe(
            Effect.map(({ jobSessions }) =>
              jobSessions?.find(({ chatId }) => chatId === snapshot.chatId),
            ),
          );
        yield* recovery.recover;
        yield* (yield* EffectWorker.OrchestrationEffectWorkerV2).drain();
        yield* Deferred.succeed(activation, undefined);
        yield* Queue.take(schedulerTicked);
        expect(probe).toHaveBeenCalledWith(-jobPgid, 0);
        expect(probe).toHaveBeenCalledWith(-workerPgid, 0);
        if (outcome !== "already exited") {
          expect(yield* jobRow).toEqual([{ job_drain_pending: 1 }]);
          expect(yield* jobStatus).toMatchObject({
            status: "blocked",
            blockedReason: "teardown_unconfirmed",
          });
          expect(yield* bridge.codeyProcess(snapshot.jobThreadId)).toMatchObject({ pgid: jobPgid });
          expect(yield* bridge.codeyProcess(snapshot.workerThreadId)).toMatchObject({
            pgid: workerPgid,
          });
          const input = { botId: snapshot.botId, chatId: snapshot.chatId };
          yield* expectCode(
            archive ? bots.reopenJob(input) : bots.resumeJob({ ...input, text: "Resume" }),
            "invalid_transition",
          );
          liveGroups.delete(workerPgid);
          yield* nextSweep;
          expect(yield* bridge.codeyProcess(snapshot.workerThreadId)).toBeUndefined();
          expect(yield* jobRow).toEqual([{ job_drain_pending: 1 }]);
          expect(yield* fs.exists(snapshot.worktree)).toBe(true);
          yield* nextSweep;
          expect(warnings).toHaveBeenCalledTimes(1);
          liveGroups.delete(jobPgid);
          yield* nextSweep;
        } else expect(warnings).not.toHaveBeenCalled();
        expect(yield* jobRow).toEqual([{ job_drain_pending: 0 }]);
        expect(yield* jobStatus).toMatchObject({
          status: archive ? "archived" : "paused",
          drainPending: false,
        });
        expect(yield* bridge.codeyProcess(snapshot.jobThreadId)).toBeUndefined();
        expect(yield* bridge.codeyProcess(snapshot.workerThreadId)).toBeUndefined();
        expect(yield* fs.exists(snapshot.worktree)).toBe(archive);
        expect(
          yield* sql`SELECT worktree_path AS path FROM y3_bot_owned_worktrees WHERE worktree_path = ${snapshot.worktree}`,
        ).toEqual(archive ? [{ path: snapshot.worktree }] : []);
        expect(
          probe.mock.calls
            .filter(([pid]) => pid === -jobPgid || pid === -workerPgid)
            .every(([, signal]) => signal === 0),
        ).toBe(true);
      }).pipe(Effect.provide(restarted.layer.pipe(Layer.provideMerge(logs))), Effect.scoped);
    }).pipe(Effect.provide(node)),
);

it.effect(
  "fences Job Host Access on restart until a non-destructive probe confirms group exit",
  () =>
    Effect.gen(function* () {
      const config = yield* makeConfig;
      const pgid = 926_682;
      const start = "Thu Jan  1 00:00:00 2026";
      const binary = "/test/codey";
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const observeGroup = vi.fn(() => Effect.succeed(`${pgid} ${pgid} ${start} ${binary}`));
      let probeError: "EPERM" | "ESRCH" | undefined;
      const kill = process.kill.bind(process);
      using probe = vi.spyOn(process, "kill").mockImplementation((pid, signal) => {
        if (pid !== -pgid) return kill(pid, signal);
        if (probeError === undefined) return true;
        throw Object.assign(new Error("Group probe failed"), { code: probeError });
      });
      const providers = { strictV3: true, strictV4: () => true };
      const snapshot = yield* Effect.gen(function* () {
        const bots = yield* getBots;
        const bridge = yield* BotBridge.BotExecutionBridge;
        const sql = yield* SqlClient.SqlClient;
        const host = yield* (yield* ServerEnvironment.ServerEnvironmentIdentity).getEnvironmentId;
        const { bot } = yield* bots.create({
          ...botInput(host),
          permissionCeiling: "full-access",
          defaultModelSelection: codeyModel,
        });
        const chat = yield* bots.createChat({
          botId: bot.id,
          title: "Restart recovery",
          permissionCeiling: "full-access",
        });
        yield* bridge.recordCodeyProcess(
          chat.threadId,
          "previous-launch",
          pgid,
          [pgid, start, binary].join("\n"),
        );
        yield* sql`INSERT INTO y3_bot_job_host_grants (request_id, bot_id, chat_id, reason, task_prompt,
        idempotency_key, target_run_id, expected_job_generation, scope_epoch, state, server_boot_id, requested_at, expires_at)
        VALUES ('previous-grant', ${bot.id}, ${chat.id}, 'Host operation', 'Read host status', 'prior',
          'bound-old-run', 0, 0, 'granted', ${bridge.jobHostBootId}, '1970-01-01T00:00:00.000Z', '1970-01-01T00:15:00.000Z')`;
        return {
          botId: bot.id,
          chatId: chat.id,
          threadId: chat.threadId,
          bootId: bridge.jobHostBootId,
        };
      }).pipe(Effect.provide(codeyFixture(config, [], [], providers).layer));
      const opened: ProviderAdapter.ProviderAdapterOpenSessionInput[] = [];
      const runtime = codeyFixture(config, [], [], {
        ...providers,
        opened,
        processSpawner: {
          ...spawner,
          string: (command, options) =>
            command._tag === "StandardCommand" &&
            command.command === "/bin/ps" &&
            command.args.at(-1) === String(pgid)
              ? observeGroup()
              : spawner.string(command, options),
        },
      });
      yield* Effect.gen(function* () {
        const bots = yield* getBots;
        const bridge = yield* BotBridge.BotExecutionBridge;
        const { botId, chatId, threadId, bootId } = snapshot;
        expect(bridge.jobHostBootId).not.toBe(bootId);
        yield* runtime.tick;
        expect(probe).toHaveBeenCalledWith(-pgid, 0);
        expect((yield* bots.get({ botId })).jobSessions![0]?.activeHostGrant).toMatchObject({
          state: "revoking",
          closeReason: "restarted",
          teardownUnconfirmed: true,
        });
        expect(yield* bridge.permissionEpoch(threadId).pipe(Effect.flip)).toMatchObject({
          reason: "host_access_teardown_unconfirmed",
        });
        probeError = "EPERM";
        expect(yield* bots.revokeJobHostAccess({ botId, chatId })).toMatchObject({
          state: "revoking",
          teardownUnconfirmed: true,
        });
        expect(yield* bridge.codeyProcess(threadId)).toMatchObject({ pgid });
        const sql = yield* SqlClient.SqlClient;
        yield* sql`UPDATE y3_bot_chats SET status = 'archived', archived_at = updated_at, job_drain_pending = 0 WHERE id = ${chatId}`;
        yield* expectCode(bots.reopenJob({ botId, chatId }), "invalid_transition");
        probeError = "ESRCH";
        expect(yield* bots.revokeJobHostAccess({ botId, chatId })).toMatchObject({
          state: "closed",
          closeReason: "restarted",
          teardownUnconfirmed: false,
        });
        expect(yield* bridge.codeyProcess(threadId)).toBeUndefined();
        expect(yield* bridge.permissionEpoch(threadId)).toBeGreaterThan(0);
        expect(opened).toEqual([]);
        const signals = probe.mock.calls
          .filter(([pid]) => pid === -pgid)
          .map(([, signal]) => signal);
        expect(signals.length).toBeGreaterThanOrEqual(3);
        expect(new Set(signals)).toEqual(new Set([0]));
        expect(observeGroup).not.toHaveBeenCalled();
      }).pipe(Effect.provide(runtime.layer));
    }).pipe(Effect.provide(node)),
);

it.effect("opens the first cold Host Home turn with coordinator tools but no external grants", () =>
  Effect.gen(function* () {
    const config = yield* makeConfig;
    const turns: McpToolkitSupport.ScriptedStartedTurn[] = [];
    const opened: ProviderAdapter.ProviderAdapterOpenSessionInput[] = [];
    const runtime = codeyFixture(config, turns, [], {
      opened,
      strictV3: true,
      strictV4: () => true,
    });
    yield* Effect.gen(function* () {
      const bots = yield* getBots;
      const host = yield* (yield* ServerEnvironment.ServerEnvironmentIdentity).getEnvironmentId;
      const threads = yield* ThreadManagementService.ThreadManagementService;
      const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
      const bridge = yield* BotBridge.BotExecutionBridge;
      const mcp = yield* McpProviderSessions.McpProviderSessions;
      const {
        bot,
        chats: [home],
      } = yield* bots.create({
        ...botInput(host),
        defaultModelSelection: codeyModel,
        permissionCeiling: "full-access",
      });
      const threadId = home!.threadId;
      yield* bots.grantHostAccess({
        botId: bot.id,
        expectedUpdatedAt: bot.updatedAt,
        confirmed: true,
      });
      expect(opened).toEqual([]);
      expect(yield* mcp.read(threadId)).toBeUndefined();
      yield* threads.dispatch(nativeMessage(threadId, "cold-host"));
      yield* worker.drain();
      expect(turns).toHaveLength(1);
      expect(opened.map(({ botPolicy }) => botPolicy)).toMatchObject([
        { strictProtocol: 4, effectiveAccessScope: "host", builtinMcp: true },
      ]);
      expect(yield* mcp.read(threadId)).toMatchObject({
        endpoint: "http://127.0.0.1/mcp",
        authorizationHeader: expect.stringMatching(/^Bearer /),
        tools: { servers: [] },
      });
      expect((yield* bridge.tools(threadId, "full-access"))?.tools.mcpServers).toEqual(
        [...coordinatorToolNames].map((name) => `t3-code/${name}`),
      );
    }).pipe(Effect.provide(runtime.layer));
  }).pipe(Effect.provide(node)),
);

it.effect.each([
  "offline revoke",
  "Bot downgrade",
  "Home downgrade",
  "unconfirmed revoke",
  "unconfirmed Bot downgrade",
  "unconfirmed Home downgrade",
] as const)("keeps Host Access explicit and recreates Home sessions on Plan and %s", (ending) =>
  Effect.gen(function* () {
    const config = yield* makeConfig;
    const opened: ProviderAdapter.ProviderAdapterOpenSessionInput[] = [];
    let v4 = false;
    let probes = 0;
    let hostExits = 0;
    let exitProved = false;
    let failClose = false;
    const turns: McpToolkitSupport.ScriptedStartedTurn[] = [];
    const runtime = codeyFixture(config, turns, [], {
      opened,
      strictV3: true,
      strictV4: () => v4,
      onCapabilityProbe: () => {
        probes++;
      },
      journalProcess: ({ botPolicy }) => {
        if (botPolicy?.ceiling === "read-only") return undefined;
        const host =
          botPolicy !== undefined &&
          "effectiveAccessScope" in botPolicy &&
          botPolicy.effectiveAccessScope === "host";
        return {
          pgid: host ? 926_461 : 926_460,
          exitProof: Effect.suspend(() =>
            !host || !failClose || exitProved
              ? Effect.void
              : Effect.die("Cannot confirm host exit"),
          ),
        };
      },
      onHostClose: Effect.sync(() => {
        hostExits++;
      }),
    });
    yield* Effect.gen(function* () {
      const bots = yield* getBots;
      const client = yield* RpcTest.makeClient(Y3BotsRpcGroup);
      const host = yield* (yield* ServerEnvironment.ServerEnvironmentIdentity).getEnvironmentId;
      const manager = yield* ProviderSessionManager.ProviderSessionManagerV2;
      const bridge = yield* BotBridge.BotExecutionBridge;
      const projects = yield* ProjectStore.ProjectStoreV2;
      const mcp = yield* McpProviderSessions.McpProviderSessions;
      const {
        bot,
        chats: [home],
      } = yield* bots.create({
        ...botInput(host),
        defaultModelSelection: codeyModel,
        permissionCeiling: "full-access",
      });
      const context = yield* bridge.context(home!.threadId, "Diagnose my LAN device");
      expect(context).toContain("use workspaceMode: bot_workspace");
      expect(context).toContain("y3_bot_send_job_message instead of creating duplicate jobs");
      expect(context).not.toContain("y3_bot_list_projects");
      const request = { botId: bot.id, expectedUpdatedAt: bot.updatedAt };
      const { workspaceRoot: cwd } = Option.getOrThrow(yield* projects.get(home!.projectId!));
      const providerSessionId = ProviderSessionId.make("scope-test");
      const open = (
        interactionMode: "plan" | "default",
        resumeFromSession?: ProviderAdapter.ProviderAdapterSessionRuntime["providerSession"],
      ) =>
        manager.open({
          threadId: home!.threadId,
          providerSessionId,
          modelSelection: BotBridge.toModelSelection(codeyModel),
          runtimePolicy: {
            cwd,
            interactionMode,
            runtimeMode: interactionMode === "plan" ? "approval-required" : "full-access",
          },
          ...(resumeFromSession === undefined
            ? {}
            : { resumeFromSession, initialNativeThreadId: "stale-native-session" }),
        });
      const reason = (error: Y3BotsError) => error.reason;
      expect(
        yield* client[rpc.grantHostAccess](request).pipe(Effect.flip, Effect.map(reason)),
      ).toBe("confirmation_required");
      expect(
        yield* client[rpc.grantHostAccess]({ ...request, confirmed: true }).pipe(
          Effect.flip,
          Effect.map(reason),
        ),
      ).toBe("host_access_unsupported");
      const narrow = (yield* bots.create({
        ...botInput(host, "Narrow Bot"),
        defaultModelSelection: codeyModel,
      })).bot;
      v4 = true;
      expect(
        yield* client[rpc.grantHostAccess]({
          botId: narrow.id,
          expectedUpdatedAt: narrow.updatedAt,
          confirmed: true,
        }).pipe(Effect.flip, Effect.map(reason)),
      ).toBe("full_access_required");
      const workspace = yield* open("default");
      expect(yield* mcp.read(home!.threadId)).toBeDefined();
      expect(yield* bridge.codeyProcess(home!.threadId)).toMatchObject({ pgid: 926_460 });
      const granted = yield* client[rpc.grantHostAccess]({ ...request, confirmed: true });
      expect(granted).toMatchObject({
        accessScope: "host",
        effectiveAccessScope: "host",
        accessScopeEpoch: 1,
        accessScopeGrantedAt: expect.any(String),
      });
      expect(yield* manager.isLive(providerSessionId)).toBe(false);
      expect(yield* mcp.read(home!.threadId)).toBeUndefined();
      expect(yield* bridge.codeyProcess(home!.threadId)).toBeUndefined();
      const firstHost = yield* open("default", workspace.providerSession);
      expect(yield* mcp.read(home!.threadId)).toBeDefined();
      expect(yield* bridge.codeyProcess(home!.threadId)).toMatchObject({ pgid: 926_461 });
      expect(opened.at(-1)).toMatchObject({
        botPolicy: { ceiling: "full-access", strictProtocol: 4, effectiveAccessScope: "host" },
      });
      expect(opened.at(-1)?.initialNativeThreadId).toBeUndefined();
      const mode = { botId: bot.id, chatId: home!.id };
      yield* client[rpc.setChatInteractionMode]({ ...mode, interactionMode: "plan" });
      expect(hostExits).toBe(1);
      expect(yield* manager.isLive(providerSessionId)).toBe(false);
      expect(yield* bridge.codeyProcess(home!.threadId)).toBeUndefined();
      const plan = yield* open("plan", firstHost.providerSession);
      expect(opened.at(-1)).toMatchObject({
        botPolicy: {
          ceiling: "read-only",
          strictProtocol: 1,
          effectiveAccessScope: "plan_workspace_readonly",
        },
      });
      expect(opened.at(-1)?.initialNativeThreadId).toBeUndefined();
      yield* client[rpc.setChatInteractionMode]({ ...mode, interactionMode: "default" });
      expect(yield* manager.isLive(providerSessionId)).toBe(false);
      yield* open("default", plan.providerSession);
      expect(opened.at(-1)).toMatchObject({
        botPolicy: { ceiling: "full-access", strictProtocol: 4 },
      });
      expect(opened.at(-1)?.initialNativeThreadId).toBeUndefined();
      expect(new Set(opened.map((input) => input.botPolicyFingerprint)).size).toBe(4);
      const expectedUpdatedAt = (yield* bots.get({ botId: bot.id })).bot.updatedAt;
      expect(
        yield* bots
          .update({ botId: bot.id, defaultModelSelection: models[1] })
          .pipe(Effect.flip, Effect.map(reason)),
      ).toBe("host_access_unsupported");
      const endHostAccess = (expectedUpdatedAt: string) => {
        if (ending.endsWith("Bot downgrade"))
          return bots
            .update({ botId: bot.id, permissionCeiling: "approval-required" })
            .pipe(Effect.asVoid);
        if (ending.endsWith("Home downgrade"))
          return bots
            .migrateChatRuntime({ ...mode, permissionCeiling: "approval-required" })
            .pipe(Effect.asVoid);
        return client[rpc.revokeHostAccess]({ botId: bot.id, expectedUpdatedAt }).pipe(
          Effect.asVoid,
        );
      };
      if (ending.endsWith("revoke")) v4 = false;
      failClose = ending.startsWith("unconfirmed");
      const previousProbes = probes;
      const result = yield* endHostAccess(expectedUpdatedAt).pipe(Effect.result);
      if (ending.endsWith("revoke")) expect(probes).toBe(previousProbes);
      if (failClose)
        expect(result).toMatchObject({
          _tag: "Failure",
          failure: { reason: "host_access_teardown_unconfirmed" },
        });
      else expect(result._tag).toBe("Success");
      expect(hostExits).toBe(2);
      expect(yield* manager.isLive(providerSessionId)).toBe(false);
      expect(yield* mcp.read(home!.threadId)).toBeUndefined();
      const updated = (yield* bots.get({ botId: bot.id })).bot;
      expect(updated).toMatchObject({
        accessScope: "workspace",
        accessScopeEpoch: 4,
        accessScopeRevokedAt: expect.any(String),
        effectiveAccessScope: failClose ? "revoking" : "workspace",
      });
      if (failClose) {
        expect(updated).toMatchObject({
          hostAccessRevoking: true,
          hostAccessError: expect.any(String),
        });
        const threads = yield* ThreadManagementService.ThreadManagementService;
        const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
        const dispatch = threads.dispatch(nativeMessage(home!.threadId, "recover-home"));
        expect(yield* dispatch.pipe(Effect.flip)).toMatchObject({
          cause: { reason: "host_access_teardown_unconfirmed" },
        });
        expect(yield* endHostAccess(updated.updatedAt).pipe(Effect.flip)).toMatchObject({
          reason: "host_access_teardown_unconfirmed",
        });
        expect((yield* bots.get({ botId: bot.id })).bot.effectiveAccessScope).toBe("revoking");
        expect(turns).toEqual([]);
        const blockedRevision = (yield* bots.list()).revision;
        exitProved = true;
        yield* endHostAccess(updated.updatedAt);
        expect((yield* bots.list()).revision).toBeGreaterThan(blockedRevision);
        const ready = (yield* bots.get({ botId: bot.id })).bot;
        expect(ready).toMatchObject({
          accessScope: "workspace",
          effectiveAccessScope: "workspace",
        });
        expect(ready.hostAccessRevoking).toBeUndefined();
        expect(ready.hostAccessError).toBeUndefined();
        yield* bridge.permissionEpoch(home!.threadId);
        yield* dispatch;
        yield* worker.drain();
        expect(turns).toHaveLength(1);
        expect(opened.at(-1)?.botPolicy).toMatchObject({ effectiveAccessScope: "workspace" });
        expect(opened.at(-1)?.initialNativeThreadId).toBeUndefined();
      }
    }).pipe(Effect.provide(runtime.layer));
  }).pipe(Effect.provide(node)),
);

it.effect(
  "keeps Home's Host Access out of Job Chats, assigned threads, Workers and Home automations",
  () =>
    Effect.gen(function* () {
      const config = yield* makeConfig;
      const turns: McpToolkitSupport.ScriptedStartedTurn[] = [];
      const opened: ProviderAdapter.ProviderAdapterOpenSessionInput[] = [];
      const runtime = codeyFixture(config, turns, [], {
        opened,
        strictV3: true,
        strictV4: () => true,
      });
      yield* Effect.gen(function* () {
        const bots = yield* getBots;
        const host = yield* (yield* ServerEnvironment.ServerEnvironmentIdentity).getEnvironmentId;
        const fs = yield* FileSystem.FileSystem;
        const threads = yield* ThreadManagementService.ThreadManagementService;
        const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
        const tracker = yield* WorktreeSetupTracker.WorktreeSetupTracker;
        const bridge = yield* BotBridge.BotExecutionBridge;
        const ordinary = yield* launchOrdinaryThread(
          "host-isolation-job",
          yield* fs.makeTempDirectoryScoped(),
        );
        const projectId = ordinary.projection.thread.projectId;
        const {
          bot,
          chats: [home],
        } = yield* bots.create({
          ...botInput(host),
          defaultModelSelection: codeyModel,
          permissionCeiling: "full-access",
          authorizedProjectIds: [projectId],
        });
        yield* bots.grantHostAccess({
          botId: bot.id,
          expectedUpdatedAt: bot.updatedAt,
          confirmed: true,
        });
        const botId = bot.id;
        const job = yield* bots.createChat({ botId, projectId, title: "Workspace job" });
        expect(yield* bridge.tools(job.threadId, "approval-required", true)).toMatchObject({
          effectiveAccessScope: "workspace",
        });
        const eligible = yield* bots.listEligibleBotsForProject({ threadId: ordinary.threadId });
        const assignment = yield* bots.assignThread({
          botId,
          threadId: ordinary.threadId,
          expectedAuthorityEpoch: 0,
          expectedConfirmationVersion: eligible.eligibleBots[0]!.confirmationVersion,
          clientRequestId: BotClientRequestId.make("host-isolation-assignment"),
        });
        expect(yield* bridge.tools(ordinary.threadId, "approval-required", true)).toMatchObject({
          effectiveAccessScope: "workspace",
        });
        const automation = yield* bots.upsertAutomation(scheduled(botId));
        yield* bots.runAutomationNow({
          botId,
          automationId: automation.id,
          clientRequestId: BotClientRequestId.make("host-isolation-automation"),
        });
        yield* worker.drain();
        expect(opened.find((entry) => entry.threadId === home!.threadId)?.botPolicy).toMatchObject({
          effectiveAccessScope: "workspace",
          strictProtocol: 3,
        });
        yield* threads.dispatch(nativeMessage(job.threadId, "host-isolation-job-message"));
        yield* worker.drain();
        const client = yield* RpcTest.makeClient(Y3BotsRpcGroup);
        const child = yield* client[rpc.delegateWorker]({
          botId,
          chatId: job.id,
          projectId,
          title: "Workspace worker",
          prompt: "Review without escalation",
          modelSelection: codeyModel,
          permissionCeiling: "approval-required",
          clientRequestId: BotClientRequestId.make("host-isolation-worker"),
        });
        yield* tracker.awaitWorkspaceRelease(child.workerThreadId!);
        yield* worker.drain();
        expect(
          opened.find((entry) => entry.threadId === child.workerThreadId)?.botPolicy,
        ).toMatchObject({ effectiveAccessScope: "workspace", strictProtocol: 3 });
        yield* bots.sendChatMessage({
          botId,
          chatId: assignment.assignment!.chatId,
          text: "Warm assigned session",
          clientRequestId: BotClientRequestId.make("host-isolation-assigned-message"),
        });
        yield* worker.drain();
        const manager = yield* ProviderSessionManager.ProviderSessionManagerV2;
        const mcp = yield* McpProviderSessions.McpProviderSessions;
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        const affected = [home!.threadId, job.threadId, ordinary.threadId, child.workerThreadId!];
        const sessions = affected.map(
          (threadId) => opened.find((entry) => entry.threadId === threadId)!.providerSessionId,
        );
        for (const [index, threadId] of affected.entries()) {
          expect(yield* manager.isLive(sessions[index]!)).toBe(true);
          expect(yield* mcp.read(threadId)).toBeDefined();
          expect(
            (yield* orchestrator.getThreadRecords(threadId, [
              "providerThreads",
            ])).providerThreads.some((thread) => thread.nativeThreadRef !== null),
          ).toBe(true);
        }
        const requestInput = {
          chatId: job.id,
          reason: "Inspect local device status",
          taskPrompt: "Read device status",
          idempotencyKey: BotClientRequestId.make("project-job-request"),
        };
        const caller = Effect.fnUntraced(function* (threadId: ThreadId) {
          const credential = yield* mcp.read(threadId);
          return {
            threadId,
            providerSessionId: credential!.providerSessionId,
            providerInstanceId: codeyModel.providerInstanceId,
          };
        });
        yield* expectCode(
          bots.requestJobHostAccess(yield* caller(child.workerThreadId!), requestInput),
          "forbidden",
        );
        const grant = yield* bots.requestJobHostAccess(yield* caller(job.threadId), requestInput);
        expect(grant.state).toBe("requested");
        const jobTurn = turns.find(({ turn }) => turn.threadId === job.threadId)!;
        const approval = yield* emitRequest(
          jobTurn,
          "command",
          jobTurn.turn.providerThread.providerSessionId!,
        );
        yield* waitFor(
          job.threadId,
          0,
          (event) => event.type === "runtime-request.updated" && event.payload.id === approval,
        );
        yield* bots.update({ botId, permissionCeiling: "read-only" });
        const { runtimeRequests } = yield* orchestrator.getThreadRecords(job.threadId, [
          "runtimeRequests",
        ]);
        expect(runtimeRequests.find(({ id }) => id === approval)?.status).not.toBe("pending");
        for (const [index, threadId] of affected.entries()) {
          expect(yield* manager.isLive(sessions[index]!)).toBe(false);
          expect(yield* mcp.read(threadId)).toBeUndefined();
          expect(
            (yield* orchestrator.getThreadRecords(threadId, [
              "providerThreads",
            ])).providerThreads.every((thread) => thread.nativeThreadRef === null),
          ).toBe(true);
        }
      }).pipe(Effect.provide(runtime.layer));
    }).pipe(Effect.provide(node)),
);

it.effect("isolates each Codey v3 tier on the same Bot thread", () =>
  Effect.gen(function* () {
    const config = yield* makeConfig;
    const opened: ProviderAdapter.ProviderAdapterOpenSessionInput[] = [];
    const runtime = codeyFixture(config, [], [], { strictV3: true, opened });
    yield* Effect.gen(function* () {
      const bots = yield* getBots;
      const identity = yield* ServerEnvironment.ServerEnvironmentIdentity;
      const projects = yield* ProjectStore.ProjectStoreV2;
      const manager = yield* ProviderSessionManager.ProviderSessionManagerV2;
      const fs = yield* FileSystem.FileSystem;
      const {
        bot,
        chats: [home],
      } = yield* bots.create({
        ...botInput(yield* identity.getEnvironmentId),
        defaultModelSelection: codeyModel,
        permissionCeiling: "full-access",
      });
      const { workspaceRoot: cwd } = Option.getOrThrow(yield* projects.get(home!.projectId!));
      const canonicalWorkspace = yield* fs.realPath(cwd);
      const providerSessionId = ProviderSessionId.make("strict-tier-isolation");
      let previous: ProviderAdapter.ProviderAdapterSessionRuntime | undefined;
      const fingerprints = new Set();
      for (const ceiling of [
        "full-access",
        "auto",
        "auto-accept-edits",
        "approval-required",
        "read-only",
      ] as const) {
        if (previous !== undefined)
          yield* bots.migrateChatRuntime({
            botId: bot.id,
            chatId: home!.id,
            permissionCeiling: ceiling,
          });
        const input = {
          threadId: home!.threadId,
          providerSessionId,
          modelSelection: BotBridge.toModelSelection(codeyModel),
          runtimePolicy: {
            runtimeMode: ceiling === "read-only" ? ("approval-required" as const) : ceiling,
            interactionMode: ceiling === "read-only" ? ("plan" as const) : ("default" as const),
            cwd,
          },
        };
        const session = yield* manager.open({
          ...input,
          ...(previous === undefined
            ? {}
            : {
                resumeFromSession: previous.providerSession,
                initialNativeThreadId: "previous-tier",
              }),
        });
        expect(session).not.toBe(previous);
        expect(opened.at(-1)).toMatchObject({
          botPolicy:
            ceiling === "read-only"
              ? { ceiling, strictProtocol: 1 }
              : { ceiling, canonicalWorkspace, strictProtocol: 3 },
        });
        expect(opened.at(-1)?.resumeFromSession).toBeUndefined();
        expect(opened.at(-1)?.initialNativeThreadId).toBeUndefined();
        fingerprints.add(opened.at(-1)?.botPolicyFingerprint);
        previous = session;
        expect(yield* manager.open(input)).toBe(session);
      }
      expect(opened).toHaveLength(5);
      expect(fingerprints.size).toBe(5);
    }).pipe(Effect.provide(runtime.layer));
  }).pipe(Effect.provide(node)),
);

it.effect("keeps all thread-scoped creation proposals and revalidates skills on confirmation", () =>
  Effect.gen(function* () {
    const config = yield* makeConfig;
    yield* Effect.gen(function* () {
      const bots = yield* getBots;
      const proposals = yield* BotProposalStore.make;
      const identity = yield* ServerEnvironment.ServerEnvironmentIdentity;
      const client = yield* RpcTest.makeClient(Y3BotsRpcGroup);
      const host = yield* identity.getEnvironmentId;
      const { name, avatar, workspaceMode, permissionCeiling, soul } = botInput(host);
      const sourceThreadId = ThreadId.make("many-create-proposals");
      const at = yield* DateTime.now;
      const draft = {
        proposalId: BotCreateProposalId.make("oldest-draft"),
        sourceThreadId,
        status: "pending",
        name,
        avatar,
        workspaceMode,
        defaultModelSelection: codeyModel,
        permissionCeiling,
        soul,
        role: "",
        enabledSkills: ["missing"],
        enabledMcpServers: [],
        requiresElevatedConfirmation: false,
        createdAt: DateTime.formatIso(at),
        expiresAt: DateTime.formatIso(DateTime.add(at, { minutes: 1 })),
      } as const;
      yield* proposals.putCreate(draft);
      for (let index = 0; index < 51; index++)
        yield* proposals.putCreate({
          ...draft,
          proposalId: BotCreateProposalId.make(`draft-${index}`),
        });
      yield* proposals.putCreate({
        ...draft,
        proposalId: BotCreateProposalId.make("other-draft"),
        sourceThreadId: ThreadId.make("other"),
      });
      const scoped = yield* client[rpc.listCreateProposals]({ sourceThreadId });
      expect(scoped).toHaveLength(52);
      expect(scoped.at(-1)?.proposalId).toBe(draft.proposalId);
      expect(yield* client[rpc.listCreateProposals]({})).toHaveLength(50);
      expect(
        yield* client[rpc.confirmCreateProposal]({ proposalId: draft.proposalId }).pipe(
          Effect.flip,
        ),
      ).toMatchObject({
        code: "invalid_input",
        skillIssues: [
          { name: "missing", status: "unsupported", reason: "not_found", maxBytes: 131_072 },
        ],
      });
      expect((yield* proposals.findCreate(draft.proposalId))?.status).toBe("pending");
      expect((yield* bots.list()).bots).toEqual([]);
    }).pipe(Effect.provide(codeyFixture(config, [], []).layer));
  }).pipe(Effect.provide(node)),
);

const botThreadWrites = Effect.fnUntraced(function* (threadId: ThreadId) {
  const eventSink = yield* EventSink.EventSinkV2;
  const sql = yield* SqlClient.SqlClient;
  const sequence = yield* eventSink.latestSequence({ threadId });
  const rows = yield* sql<{ count: number }>`
    SELECT count(*) AS count FROM orchestration_command_receipts
    WHERE aggregate_kind = 'thread' AND aggregate_id = ${threadId}
  `;
  return { sequence, receipts: rows[0]!.count };
});

it.effect.each([true, false])(
  "settles a writable Codey Job approval on delete and survives restart (Bots enabled: %s)",
  (botsEnabled) =>
    Effect.gen(function* () {
      const config = yield* makeConfig;
      const turns: McpToolkitSupport.ScriptedStartedTurn[] = [];
      const responses: ProviderAdapter.ProviderAdapterRuntimeRequestResponseInput[] = [];
      const effectFailures: unknown[] = [];
      const logs = Logger.layer([
        Logger.make(({ message }) => {
          if ([message].flat().includes("Orchestration effect execution failed")) {
            effectFailures.push(message);
          }
        }),
      ]);
      const racingInterruptId = CommandId.make("racing-job-interrupt");
      const { interrupt, writes, admittedSettle } = yield* Effect.gen(function* () {
        const bots = yield* getBots;
        const identity = yield* ServerEnvironment.ServerEnvironmentIdentity;
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        const threads = yield* ThreadManagementService.ThreadManagementService;
        const eventSink = yield* EventSink.EventSinkV2;
        const outbox = yield* EffectOutbox.EffectOutboxV2;
        const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
        const recovery = yield* ProviderRuntimeRecoveryService.ProviderRuntimeRecoveryService;
        const { bot } = yield* bots.create({
          ...botInput(yield* identity.getEnvironmentId),
          defaultModelSelection: codeyModel,
          permissionCeiling: "approval-required",
        });
        const { threadId } = yield* bots.createChat({ botId: bot.id, title: "Job" });
        yield* threads.dispatch(nativeMessage(threadId, "pending-job-write"));
        yield* worker.drain();
        const started = turns[0]!;
        expect(started.turn.runtimePolicy.runtimeMode).toBe("approval-required");
        const requestId = yield* emitRequest(
          started,
          "command",
          started.turn.providerThread.providerSessionId!,
        );
        const pending = yield* eventSink.stream({ threadId }).pipe(
          Stream.filter(
            ({ event }) =>
              event.type === "runtime-request.updated" &&
              event.payload.id === requestId &&
              event.payload.status === "pending",
          ),
          Stream.runHead,
        );
        const removal = yield* bots.remove({ botId: bot.id, confirmName: bot.name }).pipe(
          Effect.tap(({ report }) =>
            Effect.sync(() =>
              expect(report).toMatchObject({ status: "completed", lastError: null }),
            ),
          ),
          Effect.andThen(botThreadWrites(threadId)),
          Effect.forkScoped,
        );
        const stop = yield* eventSink
          .stream({
            threadId,
            afterSequence: Option.getOrThrow(pending).sequence,
          })
          .pipe(
            Stream.filter(
              ({ event }) =>
                event.type === "turn-item.updated" &&
                event.payload.type === "run_interrupt_request",
            ),
            Stream.runHead,
          );
        const stopId = Option.getOrThrow(stop).commandId!;
        const interrupt = (yield* outbox.listByCommandId(stopId)).find(
          ({ request }) => request.type === "provider-turn.interrupt",
        )!;
        const bridge = yield* BotBridge.BotExecutionBridge;
        if (interrupt.request.type !== "provider-turn.interrupt")
          throw new Error("Expected a Stop");
        const admittedSettle = yield* bridge.beforeDispatch({
          type: "thread.background-work.settle",
          commandId: CommandId.make(`${racingInterruptId}:background-work-settled`),
          threadId,
          providerThreadId: interrupt.request.providerThreadId,
          providerTurnId: interrupt.request.providerTurnId,
        });
        const draining = yield* worker.drain().pipe(Effect.forkScoped);
        const writes = yield* Fiber.join(removal);
        expect(yield* outbox.get(interrupt.id)).toMatchObject({ value: { status: "succeeded" } });
        yield* Fiber.join(draining);
        const { providerTurns, runtimeRequests } = yield* orchestrator.getThreadRecords(threadId, [
          "providerTurns",
          "runtimeRequests",
        ]);
        expect(providerTurns).toMatchObject([{ status: "interrupted" }]);
        expect(runtimeRequests).toMatchObject([{ id: requestId, status: "cancelled" }]);
        expect(responses).toEqual([]);
        expect(yield* recovery.reconcile("shutdown")).toMatchObject({ retiredEffects: 0 });
        expect(yield* botThreadWrites(threadId)).toEqual(writes);
        return { interrupt, writes, admittedSettle };
      }).pipe(Effect.provide([codeyFixture(config, turns, responses).layer, logs]), Effect.scoped);

      yield* Effect.gen(function* () {
        const { threadId, request } = interrupt;
        const outbox = yield* EffectOutbox.EffectOutboxV2;
        const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
        const recovery = yield* ProviderRuntimeRecoveryService.ProviderRuntimeRecoveryService;
        expect(yield* recovery.recover).toMatchObject({ retiredEffects: 0 });
        // Exercise the original race deterministically by delivering the same cleanup after the tombstone.
        const commandId = CommandId.make("late-job-interrupt");
        const bridge = yield* BotBridge.BotExecutionBridge;
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        const beforeDispatch = bridge.beforeDispatch;
        const dispatch = orchestrator.dispatch;
        const refusals: unknown[] = [];
        // Resume an admission made before deletion, so the locked dispatch sees the tombstone first.
        using _admission = vi
          .spyOn(bridge, "beforeDispatch")
          .mockImplementation((command) =>
            command.commandId === admittedSettle.commandId
              ? Effect.succeed(admittedSettle)
              : beforeDispatch(command),
          );
        using _dispatch = vi.spyOn(orchestrator, "dispatch").mockImplementation((command) => {
          const result = dispatch(command);
          return command.commandId === admittedSettle.commandId
            ? result.pipe(Effect.tapError((error) => Effect.sync(() => refusals.push(error))))
            : result;
        });
        yield* outbox.enqueue(
          [commandId, racingInterruptId].map((id) => ({ id, commandId: id, threadId, request })),
        );
        yield* worker.drain();
        expect(refusals).toMatchObject([
          { _tag: "OrchestratorDispatchError", cause: { _tag: "Y3BotsError", code: "deleted" } },
        ]);
        for (const id of [commandId, racingInterruptId]) {
          expect(yield* outbox.get(id)).toMatchObject({
            value: { lastError: null, status: "succeeded" },
          });
        }
        expect(yield* recovery.reconcile("shutdown")).toMatchObject({ retiredEffects: 0 });
        expect(yield* botThreadWrites(threadId)).toEqual(writes);
      }).pipe(Effect.provide([harness({ ...config, botsEnabled }).layer, logs]), Effect.scoped);
      expect(effectFailures).toEqual([]);
    }).pipe(Effect.provide(node)),
);

it.effect.each(["unchanged", "pause", "delete", "tighten", "after-dispatch"] as const)(
  "rechecks Codey approval authority (%s)",
  (action) =>
    Effect.gen(function* () {
      const config = yield* makeConfig;
      const turns: McpToolkitSupport.ScriptedStartedTurn[] = [];
      const responses: ProviderAdapter.ProviderAdapterRuntimeRequestResponseInput[] = [];
      const runtime = codeyFixture(config, turns, responses);
      yield* Effect.gen(function* () {
        const bots = yield* getBots;
        const identity = yield* ServerEnvironment.ServerEnvironmentIdentity;
        const threads = yield* ThreadManagementService.ThreadManagementService;
        const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
        const {
          bot,
          chats: [home],
        } = yield* bots.create({
          ...botInput(yield* identity.getEnvironmentId),
          defaultModelSelection: codeyModel,
          permissionCeiling: "approval-required",
        });
        const threadId = home!.threadId;
        yield* threads.dispatch(nativeMessage(threadId, "approval-start"));
        yield* worker.drain();
        const started = turns[0]!;
        const providerSessionId = started.turn.providerThread.providerSessionId!;
        const requestId = yield* emitRequest(started, "command", providerSessionId);
        yield* waitFor(
          threadId,
          0,
          (event) => event.type === "runtime-request.updated" && event.payload.id === requestId,
        );
        if (action === "pause") yield* bots.pause({ botId: bot.id });
        else if (action === "delete") {
          const removal = yield* bots
            .remove({ botId: bot.id, confirmName: bot.name })
            .pipe(Effect.forkScoped);
          yield* waitFor(
            threadId,
            0,
            (event) =>
              event.type === "turn-item.updated" && event.payload.type === "run_interrupt_request",
          );
          yield* worker.drain();
          yield* Fiber.join(removal);
        } else if (action === "tighten")
          yield* bots.update({ botId: bot.id, permissionCeiling: "read-only" });
        const result = yield* threads
          .dispatch(
            ThreadManagementService.withCreationProvenance(
              {
                type: "runtime-request.respond",
                threadId,
                commandId: CommandId.make("stale-codey-approval"),
                requestId,
                decision: "accept",
              },
              { createdBy: "user", creationSource: "web" },
            ),
          )
          .pipe(Effect.result);
        const dispatched = action === "unchanged" || action === "after-dispatch";
        expect(result._tag).toBe(dispatched ? "Success" : "Failure");
        if (action === "after-dispatch")
          yield* bots.update({ botId: bot.id, permissionCeiling: "read-only" });
        yield* worker.drain();
        expect(responses).toEqual(
          action === "unchanged" ? [{ requestId, decision: "accept" }] : [],
        );
      }).pipe(Effect.provide(runtime.layer));
    }).pipe(Effect.provide(node)),
);

it.effect("validates retained skills when switching the default provider to Codey", () =>
  Effect.gen(function* () {
    const config = yield* makeConfig;
    const runtime = codeyFixture(config, [], []);
    yield* Effect.gen(function* () {
      const bots = yield* getBots;
      const identity = yield* ServerEnvironment.ServerEnvironmentIdentity;
      const { bot } = yield* bots.create({
        ...botInput(yield* identity.getEnvironmentId),
        enabledSkills: ["missing"],
      });
      const switchProvider = { botId: bot.id, defaultModelSelection: codeyModel };
      expect(yield* bots.update(switchProvider).pipe(Effect.flip)).toMatchObject({
        code: "invalid_input",
        skillIssues: [{ name: "missing", status: "unsupported", reason: "not_found" }],
      });
      expect((yield* bots.get({ botId: bot.id })).bot.defaultModelSelection).toEqual(models[0]);
      expect(yield* bots.update({ ...switchProvider, enabledSkills: [] })).toMatchObject({
        defaultModelSelection: codeyModel,
        enabledSkills: [],
      });
    }).pipe(Effect.provide(runtime.layer));
  }).pipe(Effect.provide(node)),
);

it.effect.each([1, 2, 3] as const)(
  "enforces Codey v%i skill pins before opening a provider session and requires explicit reauthorization",
  (protocol) =>
    Effect.gen(function* () {
      const config = yield* makeConfig;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const digest = yield* Effect.service(Digest.Digest).pipe(
        Effect.provide(Digest.layerWebCrypto),
      );
      const contents = (name: string, body: string) =>
        `---\nname: ${name}\ndescription: test skill\n---\n${body}\n`;
      const sized = (name: string, bytes: number) =>
        contents(name, "x".repeat(bytes - contents(name, "").length));
      const original = sized("review", 84_729);
      const changed = contents("review", "Changed without authorization");
      const reviewDir = path.join(config.baseDir, "review");
      yield* fs.makeDirectory(reviewDir);
      const review = path.join(reviewDir, "SKILL.md");
      yield* fs.writeFileString(review, original);
      const otherDir = path.join(config.baseDir, "other");
      yield* fs.makeDirectory(otherDir);
      const other = path.join(otherDir, "SKILL.md");
      yield* fs.writeFileString(other, sized("other", 55_780));
      const boundary = path.join(config.baseDir, "boundary.md");
      yield* fs.writeFileString(boundary, sized("boundary", 131_072));
      const big = path.join(config.baseDir, "big.md");
      yield* fs.writeFileString(big, sized("big", 131_073));
      const opened: ProviderAdapter.ProviderAdapterOpenSessionInput[] = [];
      const runtime = codeyFixture(config, [], [], {
        opened,
        strictV3: protocol === 3,
        skills: [
          { name: "review", path: review, enabled: true },
          { name: "other", path: other, enabled: true },
          { name: "boundary", path: boundary, enabled: true },
          { name: "big", path: big, enabled: true },
        ],
      });
      yield* Effect.gen(function* () {
        const bots = yield* getBots;
        const identity = yield* ServerEnvironment.ServerEnvironmentIdentity;
        const projects = yield* ProjectService.ProjectService;
        const threads = yield* ThreadManagementService.ThreadManagementService;
        const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
        const store = yield* BotStore.BotStore;
        const manager = yield* ProviderSessionManager.ProviderSessionManagerV2;
        const { id: projectId } = yield* projects.create({
          projectId: ProjectId.make("pinned-skills"),
          commandId: CommandId.make("create:pinned-skills"),
          title: "Pinned skills",
          workspaceRoot: config.baseDir,
        });
        const client = yield* RpcTest.makeClient(Y3BotsRpcGroup);
        const maxBytes = 131_072;
        const tooLarge = {
          name: "big",
          status: "unsupported",
          reason: "too_large",
          sizeBytes: 131_073,
          maxBytes,
        } as const;
        const missing = {
          name: "missing",
          status: "unsupported",
          reason: "not_found",
          maxBytes,
        } as const;
        const selection = {
          providerInstanceId: codeyModel.providerInstanceId,
          authorizedProjectIds: [projectId],
        };
        expect(
          yield* client[rpc.checkSkillCompatibility]({
            ...selection,
            selectedSkills: ["review", "other", "boundary", "big", "missing"],
          }),
        ).toEqual({
          maxBytes,
          skills: [
            { name: "review", sizeBytes: 84_729, status: "supported", maxBytes },
            { name: "other", sizeBytes: 55_780, status: "supported", maxBytes },
            { name: "boundary", sizeBytes: 131_072, status: "supported", maxBytes },
            tooLarge,
            missing,
          ],
        });
        const input = {
          ...botInput(yield* identity.getEnvironmentId),
          workspaceMode: "project",
          projectId,
          defaultModelSelection: codeyModel,
          permissionCeiling: protocol === 1 ? "read-only" : "approval-required",
        } as const;
        expect(
          yield* client[rpc.create]({
            ...input,
            enabledSkills: ["big", "missing"],
          }).pipe(Effect.flip),
        ).toMatchObject({ code: "invalid_input", skillIssues: [tooLarge, missing] });
        const { bot } = yield* bots.create({
          ...input,
          enabledSkills: ["review", "other", "boundary"],
        });
        expect(
          yield* client[rpc.update]({
            botId: bot.id,
            enabledSkills: ["review", "other", "boundary", "big"],
          }).pipe(Effect.flip),
        ).toMatchObject({ code: "invalid_input", skillIssues: [tooLarge] });
        const job = yield* bots.createChat({ botId: bot.id, projectId, title: "Pinned job" });
        const scopedPins = store
          .skillPins(bot.id)
          .pipe(Effect.map((pins) => pins.filter((pin) => pin.projectId === projectId)));
        const pin = {
          projectId,
          workspace: yield* fs.realPath(config.baseDir),
          name: "review",
          path: yield* fs.realPath(review),
          sha256: yield* digest.digestHex(Digest.sha256, new TextEncoder().encode(original)),
        };
        expect(yield* scopedPins).toContainEqual(pin);
        yield* fs.writeFileString(review, changed);
        expect(
          (yield* client[rpc.checkSkillCompatibility]({
            botId: bot.id,
            selectedSkills: ["review"],
          })).skills,
        ).toEqual([
          {
            name: "review",
            sizeBytes: changed.length,
            status: "unsupported",
            reason: "changed_since_pin",
            maxBytes,
          },
        ]);
        expect(
          yield* client[rpc.authorizeProject]({
            botId: bot.id,
            projectId,
            confirmed: true,
          }).pipe(Effect.flip),
        ).toMatchObject({
          code: "invalid_input",
          skillIssues: [{ name: "review", reason: "changed_since_pin", status: "unsupported" }],
        });
        yield* fs.remove(other);
        yield* bots.update({ botId: bot.id, enabledSkills: ["review"] });
        const newProject = yield* initGitProject();
        expect(
          yield* client[rpc.authorizeProject]({
            botId: bot.id,
            projectId: newProject.id,
            confirmed: true,
          }).pipe(Effect.flip),
        ).toMatchObject({
          code: "invalid_input",
          skillIssues: [{ name: "review", reason: "changed_since_pin", status: "unsupported" }],
        });
        expect(yield* store.isProjectAuthorized(bot.id, newProject.id)).toBe(false);
        expect(yield* store.skillPins(bot.id)).not.toContainEqual(
          expect.objectContaining({ projectId: newProject.id }),
        );
        yield* fs.writeFileString(review, sized("review", 131_073));
        expect(
          yield* client[rpc.authorizeProject]({
            botId: bot.id,
            projectId: newProject.id,
            confirmed: true,
          }).pipe(Effect.flip),
        ).toMatchObject({
          code: "invalid_input",
          skillIssues: [{ ...tooLarge, name: "review" }],
        });
        expect(yield* store.isProjectAuthorized(bot.id, newProject.id)).toBe(false);
        const attempt = manager.open({
          threadId: job.threadId,
          providerSessionId: ProviderSessionId.make("pinned-skills"),
          modelSelection: BotBridge.toModelSelection(codeyModel),
          runtimePolicy: {
            cwd: config.baseDir,
            runtimeMode: "approval-required",
            interactionMode: protocol === 1 ? "plan" : "default",
          },
        });
        const reauthorizationRequired = (message: string) =>
          attempt.pipe(
            Effect.flip,
            Effect.tap((failure) =>
              Effect.sync(() => {
                expect(failure).toMatchObject({
                  cause: expect.objectContaining({ message: expect.stringContaining(message) }),
                });
                expect(opened).toEqual([]);
              }),
            ),
            Effect.asVoid,
          );
        yield* reauthorizationRequired("131073 bytes; limit 131072 bytes");
        yield* fs.remove(review);
        yield* reauthorizationRequired("Reauthorize the skill");
        yield* fs.symlink(otherDir, review);
        yield* reauthorizationRequired("Reauthorize the skill");
        yield* fs.remove(review);
        yield* fs.writeFileString(review, changed);
        yield* reauthorizationRequired("Reauthorize the skill");
        expect(yield* scopedPins).toEqual([pin]);
        const unchanged = yield* bots.update({ botId: bot.id, enabledSkills: ["review"] });
        expect(yield* scopedPins).toEqual([pin]);
        const reauthorized = yield* bots.update({
          botId: bot.id,
          enabledSkills: ["review"],
          reauthorizeSkills: true,
          expectedUpdatedAt: unchanged.updatedAt,
        });
        expect(reauthorized.authVersion).toBe(unchanged.authVersion + 1);
        const sha256 = yield* digest.digestHex(Digest.sha256, new TextEncoder().encode(changed));
        expect(yield* scopedPins).toEqual([{ ...pin, sha256 }]);
        yield* threads.dispatch(nativeMessage(job.threadId, "pin-check"));
        yield* worker.drain();
        expect(opened).toHaveLength(1);
        expect(opened[0]?.botPolicy).toMatchObject({ strictProtocol: protocol });
        expect(opened[0]?.botPolicy?.skills).toEqual([
          { name: pin.name, path: pin.path, ...(protocol === 1 ? {} : { sha256 }) },
        ]);
      }).pipe(Effect.provide(BotStore.layer.pipe(Layer.provideMerge(runtime.layer))));
    }).pipe(Effect.provide(node)),
);

it.effect.each([
  "response authority",
  "Codey approval admission",
  "after decision consumption",
] as const)("settles Job approval delivery correctly when a failure occurs at %s", (stage) =>
  Effect.gen(function* () {
    const config = yield* makeConfig;
    const turns: McpToolkitSupport.ScriptedStartedTurn[] = [];
    const delivered: ProviderAdapter.ProviderAdapterRuntimeRequestResponseInput[] = [];
    let beforeApproval: Effect.Effect<void, never> = Effect.void;
    const runtime = codeyFixture(config, turns, delivered, {
      beforeApprovalSend: Effect.suspend(() => beforeApproval),
      ...(stage !== "after decision consumption"
        ? {}
        : {
            afterRuntimeResponse: ({ requestId }) =>
              Effect.fail(
                new ProviderAdapter.ProviderAdapterRuntimeRequestResponseError({
                  driver: codeyDriver,
                  requestId,
                  deliveryUncertain: true,
                  cause: "Transport closed after the decision was consumed.",
                }),
              ),
          }),
    });
    yield* Effect.gen(function* () {
      const bots = yield* getBots;
      const sql = yield* SqlClient.SqlClient;
      const threads = yield* ThreadManagementService.ThreadManagementService;
      const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
      const outbox = yield* EffectOutbox.EffectOutboxV2;
      const host = yield* (yield* ServerEnvironment.ServerEnvironmentIdentity).getEnvironmentId;
      const { bot } = yield* bots.create({
        ...botInput(host),
        defaultModelSelection: codeyModel,
        permissionCeiling: "approval-required",
      });
      const { threadId } = yield* bots.createChat({ botId: bot.id, title: "SQLite recovery" });
      yield* threads.dispatch(nativeMessage(threadId, "approval-after-sqlite-recovers"));
      yield* worker.drain();
      const providerSessionId = turns[0]!.turn.providerThread.providerSessionId!;
      const requestId = yield* emitRequest(turns[0]!, "command", providerSessionId);
      yield* waitFor(
        threadId,
        0,
        (event) => event.type === "runtime-request.updated" && event.payload.id === requestId,
      );
      const commandId = CommandId.make("respond-after-sqlite-recovers");
      yield* threads.dispatch(
        ThreadManagementService.withCreationProvenance(
          {
            type: "runtime-request.respond",
            threadId,
            commandId,
            requestId,
            decision: "accept",
          },
          { createdBy: "user", creationSource: "web" },
        ),
      );
      const removeAuthorityTable =
        sql`ALTER TABLE y3_bot_permission_epochs RENAME TO temporarily_unavailable_epochs`.pipe(
          Effect.asVoid,
          Effect.orDie,
        );
      if (stage === "response authority") yield* removeAuthorityTable;
      else if (stage === "Codey approval admission") beforeApproval = removeAuthorityTable;
      yield* worker.drain();
      if (stage === "after decision consumption") {
        yield* TestClock.adjust("30 seconds");
        yield* worker.drain();
        expect(delivered).toEqual([{ requestId, decision: "accept" }]);
        expect(yield* outbox.listByCommandId(commandId)).toMatchObject([
          {
            attemptCount: 1,
            status: "failed",
            lastError: expect.stringContaining("Could not confirm delivery"),
          },
        ]);
        yield* waitFor(
          threadId,
          0,
          (event) =>
            event.type === "turn-item.updated" &&
            event.payload.title === "Answer delivery not confirmed",
        );
        return;
      }
      expect(delivered).toEqual([]);
      expect(yield* outbox.listByCommandId(commandId)).toMatchObject([
        {
          attemptCount: 1,
          status: "pending",
          lastError: expect.stringContaining("Failed to respond"),
        },
      ]);
      beforeApproval = Effect.void;
      yield* sql`ALTER TABLE temporarily_unavailable_epochs RENAME TO y3_bot_permission_epochs`;
      yield* TestClock.adjust("100 millis");
      yield* worker.drain();
      expect(delivered).toEqual([{ requestId, decision: "accept" }]);
      expect(yield* outbox.listByCommandId(commandId)).toMatchObject([
        { attemptCount: 2, status: "succeeded" },
      ]);
    }).pipe(Effect.provide(runtime.layer));
  }).pipe(Effect.provide(node)),
);

it.effect.each([
  "turn-start admission",
  "session open",
  "approval recheck",
  "approval policy evaluation",
] as const)("retries %s after a strict MCP project lookup fails", (stage) =>
  Effect.gen(function* () {
    const config = yield* makeConfig;
    const turns: McpToolkitSupport.ScriptedStartedTurn[] = [];
    const delivered: ProviderAdapter.ProviderAdapterRuntimeRequestResponseInput[] = [];
    let failLookup = false;
    let failures = 0;
    const failureSpan =
      stage === "turn-start admission" || stage === "approval policy evaluation"
        ? "BotPermissions.resolve"
        : "BotMcpCompatibility.resolve";
    const runtime = codeyFixture(config, turns, delivered, {
      settings: { mcpServers: { logs: fixtureMcpHttp } },
      beforeProjectLookup: () =>
        Effect.gen(function* () {
          const span = yield* Effect.currentSpan.pipe(Effect.option);
          if (!failLookup || Option.getOrUndefined(span)?.name !== failureSpan) return;
          failLookup = false;
          failures++;
          return yield* new ProjectStore.ProjectStoreV2Error({
            operation: "get",
            cause: "Transient SQLite project read failure",
          });
        }),
    });
    yield* Effect.gen(function* () {
      const bots = yield* getBots;
      const threads = yield* ThreadManagementService.ThreadManagementService;
      const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
      const outbox = yield* EffectOutbox.EffectOutboxV2;
      const host = yield* (yield* ServerEnvironment.ServerEnvironmentIdentity).getEnvironmentId;
      const project =
        stage === "turn-start admission" || stage === "approval policy evaluation"
          ? yield* initGitProject("strict-mcp-lookup")
          : undefined;
      const { bot } = yield* bots.create({
        ...botInput(host),
        defaultModelSelection: codeyModel,
        permissionCeiling: "approval-required",
        enabledMcpServers: ["logs"],
        ...(project === undefined ? {} : { authorizedProjectIds: [project.id] }),
      });
      const chat = yield* bots.createChat({
        botId: bot.id,
        title: "MCP lookup retry",
        ...(project === undefined ? {} : { projectId: project.id }),
      });
      const message = nativeMessage(chat.threadId, "strict-mcp-lookup-retry");
      yield* threads.dispatch(message);
      if (stage === "turn-start admission" || stage === "session open") {
        failLookup = true;
        yield* worker.drain().pipe(Effect.withTracerEnabled(true));
        expect(failures).toBe(1);
        expect(turns).toHaveLength(0);
        const startEffect = outbox
          .listByCommandId(message.commandId)
          .pipe(
            Effect.map((effects) =>
              effects.find(({ request }) => request.type === "provider-turn.start"),
            ),
          );
        expect(yield* startEffect).toMatchObject({ status: "pending", attemptCount: 1 });
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        const records = orchestrator.getThreadRecords(chat.threadId, ["runs", "turnItems"]);
        expect((yield* records).runs).toMatchObject([{ status: "starting" }]);
        yield* TestClock.adjust("100 millis");
        yield* worker.drain();
        expect(yield* startEffect).toMatchObject({ status: "succeeded", attemptCount: 2 });
        expect(turns).toHaveLength(1);
        expect((yield* records).turnItems).not.toContainEqual(
          expect.objectContaining({ title: "Bot turn refused" }),
        );
        return;
      }

      yield* worker.drain();
      const providerSessionId = turns[0]!.turn.providerThread.providerSessionId!;
      const requestId = yield* emitRequest(turns[0]!, "command", providerSessionId);
      yield* waitFor(
        chat.threadId,
        0,
        (event) => event.type === "runtime-request.updated" && event.payload.id === requestId,
      );
      const commandId = CommandId.make("approval-after-strict-mcp-lookup");
      yield* threads.dispatch(
        ThreadManagementService.withCreationProvenance(
          {
            type: "runtime-request.respond",
            threadId: chat.threadId,
            commandId,
            requestId,
            decision: "accept",
          },
          { createdBy: "user", creationSource: "web" },
        ),
      );
      failLookup = true;
      yield* worker.drain().pipe(Effect.withTracerEnabled(true));
      expect(failures).toBe(1);
      expect(delivered).toEqual([]);
      expect(yield* outbox.listByCommandId(commandId)).toMatchObject([
        { attemptCount: 1, status: "pending" },
      ]);
      yield* TestClock.adjust("100 millis");
      yield* worker.drain();
      expect(delivered).toEqual([{ requestId, decision: "accept" }]);
      expect(yield* outbox.listByCommandId(commandId)).toMatchObject([
        { attemptCount: 2, status: "succeeded" },
      ]);
    }).pipe(Effect.provide(runtime.layer));
  }).pipe(Effect.provide(node)),
);

it.effect("isolates failed grant and Bot reconciliation without removing a Job Host fence", () =>
  Effect.gen(function* () {
    const config = yield* makeConfig;
    const runtime = harness(config);
    yield* Effect.gen(function* () {
      const bots = yield* getBots;
      const bridge = yield* BotBridge.BotExecutionBridge;
      const sql = yield* SqlClient.SqlClient;
      const store = yield* BotStore.BotStore;
      const host = yield* (yield* ServerEnvironment.ServerEnvironmentIdentity).getEnvironmentId;
      const { bot: broken } = yield* bots.create(botInput(host, "Broken"));
      const badDrain = yield* bots.createChat({ botId: broken.id, title: "Broken drain" });
      yield* TestClock.adjust("1 millis");
      const { bot: healthy } = yield* bots.create(botInput(host, "Healthy"));
      const stuck = yield* bots.createChat({ botId: healthy.id, title: "Fenced grant" });
      const expires = yield* bots.createChat({ botId: healthy.id, title: "Expiring grant" });
      const goodDrain = yield* bots.createChat({ botId: healthy.id, title: "Healthy drain" });
      yield* store.advancePermissionEpoch(stuck.threadId, true);
      yield* sql`UPDATE y3_bot_chats SET job_control = 'paused', job_drain_pending = 1
        WHERE id IN (${badDrain.id}, ${goodDrain.id})`;
      yield* sql`UPDATE y3_bot_chats SET frozen_model_selection = 'invalid JSON' WHERE id = ${badDrain.id}`;
      yield* sql`INSERT INTO y3_bot_job_host_grants
        (request_id, bot_id, chat_id, reason, task_prompt, idempotency_key, expected_job_generation,
         scope_epoch, state, close_reason, server_boot_id, requested_at, expires_at, teardown_unconfirmed)
        VALUES
          ('a-stuck', ${healthy.id}, ${stuck.id}, '', '', 'stuck', 0, 1, 'revoking', 'revoked',
           ${bridge.jobHostBootId}, '2025-01-01T00:00:00Z', '2025-01-02T00:00:00Z', 1),
          ('b-expires', ${healthy.id}, ${expires.id}, '', '', 'expires', 0, 0, 'requested', NULL,
           ${bridge.jobHostBootId}, '2025-01-01T00:00:00Z', '2025-01-02T00:00:00Z', 0)`;
      yield* sql`CREATE TRIGGER fail_job_host_close BEFORE UPDATE OF state ON y3_bot_job_host_grants
        WHEN OLD.request_id = 'a-stuck' AND NEW.state = 'closed'
        BEGIN SELECT RAISE(ABORT, 'test storage failure'); END`;
      yield* TestClock.setTime(Date.parse("2026-08-03T00:00:00Z"));

      yield* runtime.tick;
      expect(yield* store.permissionTeardownPending(stuck.threadId)).toBe(true);
      expect(
        yield* sql`SELECT request_id, state, close_reason, teardown_unconfirmed
          FROM y3_bot_job_host_grants ORDER BY request_id`,
      ).toEqual([
        {
          request_id: "a-stuck",
          state: "revoking",
          close_reason: "revoked",
          teardown_unconfirmed: 1,
        },
        {
          request_id: "b-expires",
          state: "closed",
          close_reason: "expired",
          teardown_unconfirmed: 0,
        },
      ]);
      expect(
        yield* sql`SELECT job_drain_pending FROM y3_bot_chats WHERE id = ${goodDrain.id}`,
      ).toEqual([{ job_drain_pending: 0 }]);

      yield* sql`DROP TRIGGER fail_job_host_close`;
      yield* runtime.tick;
      expect(yield* store.permissionTeardownPending(stuck.threadId)).toBe(false);
    }).pipe(Effect.provide(BotStore.layer.pipe(Layer.provideMerge(runtime.layer))));
  }).pipe(Effect.provide(node)),
);

it.effect("retries degraded MCP on the next Job turn without changing the saved allowlist", () =>
  Effect.gen(function* () {
    const config = yield* makeConfig;
    const turns: McpToolkitSupport.ScriptedStartedTurn[] = [];
    const opened: ProviderAdapter.ProviderAdapterOpenSessionInput[] = [];
    const closed: ThreadId[] = [];
    let recovered = false;
    const runtime = codeyFixture(config, turns, [], {
      opened,
      onSessionClose: (threadId) =>
        Effect.sync(() => {
          closed.push(threadId);
        }),
      onSessionOpen: (input) =>
        input.reportBotMcpRuntimeStatus?.(
          recovered
            ? { serverName: "logs", isBuiltinGateway: false, status: "available", retryable: false }
            : {
                serverName: "logs",
                isBuiltinGateway: false,
                status: "unavailable",
                reason: "http_error",
                httpStatus: 503,
                retryable: true,
              },
        ) ?? Effect.void,
    });
    yield* Effect.gen(function* () {
      const bots = yield* getBots;
      const client = yield* RpcTest.makeClient(Y3BotsRpcGroup);
      const threads = yield* ThreadManagementService.ThreadManagementService;
      const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
      const host = yield* (yield* ServerEnvironment.ServerEnvironmentIdentity).getEnvironmentId;
      const { bot } = yield* bots.create({
        ...botInput(host),
        defaultModelSelection: codeyModel,
        permissionCeiling: "approval-required",
      });
      const chat = yield* bots.createChat({ botId: bot.id, title: "MCP recovery" });
      const retryInput = { botId: bot.id, chatId: chat.id, serverName: "logs" };
      yield* threads.dispatch(nativeMessage(chat.threadId, "mcp-before-retry"));
      yield* worker.drain();
      expect((yield* bots.get({ botId: bot.id })).mcpRuntimeStatus).toMatchObject([
        { serverName: "logs", status: "unavailable", reason: "http_error", httpStatus: 503 },
      ]);
      yield* expectCode(client[rpc.retryMcpRuntime](retryInput), "invalid_transition");
      const first = turns[0]!;
      yield* finishTurn(first, "Done without logs");
      yield* waitFor(
        chat.threadId,
        0,
        (event) =>
          event.type === "run.updated" &&
          event.payload.id === first.turn.runId &&
          event.payload.completedAt !== null,
      );
      yield* worker.drain();
      recovered = true;
      yield* client[rpc.retryMcpRuntime](retryInput);
      expect(closed).toContain(chat.threadId);
      expect((yield* bots.get({ botId: bot.id })).mcpRuntimeStatus).toBeUndefined();
      yield* threads.dispatch(nativeMessage(chat.threadId, "mcp-after-retry"));
      yield* worker.drain();
      const detail = yield* bots.get({ botId: bot.id });
      expect(opened.filter(({ threadId }) => threadId === chat.threadId)).toHaveLength(2);
      expect(detail.bot.enabledMcpServers).toEqual(bot.enabledMcpServers);
      expect(detail.mcpRuntimeStatus).toMatchObject([{ serverName: "logs", status: "available" }]);
    }).pipe(Effect.provide(runtime.layer));
  }).pipe(Effect.provide(node)),
);

it.effect.each(["pause", "delete", "tool", "gateway", "gateway during write"] as const)(
  "orders %s against the final Codey approval response",
  (action) =>
    Effect.gen(function* () {
      const config = yield* makeConfig;
      const atSend = yield* Deferred.make<void>();
      const resumeSend = yield* Deferred.make<void>();
      const turns: McpToolkitSupport.ScriptedStartedTurn[] = [];
      const responses: ProviderAdapter.ProviderAdapterRuntimeRequestResponseInput[] = [];
      const holdSend = Deferred.succeed(atSend, undefined).pipe(
        Effect.andThen(Deferred.await(resumeSend)),
      );
      const runtime = codeyFixture(
        config,
        turns,
        responses,
        action === "gateway during write"
          ? { beforeApprovalWrite: holdSend }
          : { beforeApprovalSend: holdSend },
      );
      yield* Effect.gen(function* () {
        const bots = yield* getBots;
        const settings = yield* ServerSettings.ServerSettingsService;
        const identity = yield* ServerEnvironment.ServerEnvironmentIdentity;
        const threads = yield* ThreadManagementService.ThreadManagementService;
        const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
        const retained = "t3-code/t3_thread_read";
        const {
          bot,
          chats: [home],
        } = yield* bots.create({
          ...botInput(yield* identity.getEnvironmentId),
          defaultModelSelection: codeyModel,
          permissionCeiling: "approval-required",
          enabledMcpServers: [retained, "t3-code/task_status"],
        });
        const threadId = home!.threadId;
        yield* threads.dispatch(nativeMessage(threadId, "racing-approval"));
        yield* worker.drain();
        const started = turns[0]!;
        const requestId = yield* emitRequest(
          started,
          "command",
          started.turn.providerThread.providerSessionId!,
        );
        yield* waitFor(
          threadId,
          0,
          (event) => event.type === "runtime-request.updated" && event.payload.id === requestId,
        );
        yield* threads.dispatch(
          ThreadManagementService.withCreationProvenance(
            {
              type: "runtime-request.respond",
              threadId,
              commandId: CommandId.make("race-approval"),
              requestId,
              decision: "accept",
            },
            { createdBy: "user", creationSource: "web" },
          ),
        );
        const sending = yield* worker.drain().pipe(Effect.forkScoped);
        yield* Deferred.await(atSend);
        const removing =
          action !== "delete"
            ? undefined
            : yield* bots.remove({ botId: bot.id, confirmName: bot.name }).pipe(Effect.forkScoped);
        if (action === "pause") yield* bots.pause({ botId: bot.id });
        else if (action === "tool") {
          const updated = yield* bots.update({ botId: bot.id, enabledMcpServers: [retained] });
          expect(updated.status).toBe("active");
          expect(updated.enabledMcpServers).toEqual([retained]);
        } else if (action === "gateway") {
          yield* settings.updateSettings({ mcpGatewayEnabled: false });
        } else if (action === "delete") {
          yield* waitFor(
            threadId,
            0,
            (event) =>
              event.type === "turn-item.updated" && event.payload.type === "run_interrupt_request",
          );
        }
        const disabling =
          action === "gateway during write"
            ? yield* settings.updateSettings({ mcpGatewayEnabled: false }).pipe(
                Effect.tap(() =>
                  Effect.sync(() => expect(responses).toEqual([{ requestId, decision: "accept" }])),
                ),
                Effect.forkScoped({ startImmediately: true }),
              )
            : undefined;
        if (disabling) expect((yield* settings.getSettings).mcpGatewayEnabled).toBe(true);
        yield* Deferred.succeed(resumeSend, undefined);
        yield* Fiber.join(sending);
        yield* worker.drain();
        if (removing) yield* Fiber.join(removing);
        if (disabling) expect((yield* Fiber.join(disabling)).mcpGatewayEnabled).toBe(false);
        expect(responses).toEqual([
          { requestId, decision: disabling === undefined ? "cancel" : "accept" },
        ]);
      }).pipe(Effect.provide(runtime.layer));
    }).pipe(Effect.provide(node)),
);

it.effect("refuses a read-only chat on an adapter without a strict sandbox", () =>
  Effect.gen(function* () {
    const config = yield* makeConfig;
    yield* Effect.gen(function* () {
      const bots = yield* getBots;
      const identity = yield* ServerEnvironment.ServerEnvironmentIdentity;
      const input = botInput(yield* identity.getEnvironmentId);
      const refused = yield* bots
        .create({ ...input, defaultModelSelection: models[2] })
        .pipe(Effect.flip);
      expect(refused).toMatchObject({ code: "unavailable", reason: "sandbox_unavailable" });
      const { bot } = yield* bots.create(input);
      const job = yield* bots.createChat({ botId: bot.id, title: "Existing job" });
      const modelSelection = models[2];
      const errors = yield* Effect.all([
        bots.update({ botId: bot.id, defaultModelSelection: modelSelection }).pipe(Effect.flip),
        bots
          .createChat({ botId: bot.id, title: "Unsupported job", modelSelection })
          .pipe(Effect.flip),
        bots
          .migrateChatRuntime({ botId: bot.id, chatId: job.id, modelSelection })
          .pipe(Effect.flip),
      ]);
      expect(errors.map(({ reason }) => reason)).toEqual(Array(3).fill("sandbox_unavailable"));
    }).pipe(Effect.provide(harness(config).layer));
  }).pipe(Effect.provide(node)),
);

it.effect(
  "intersects the host grant and actual Git project settings before freezing an autonomous run",
  () =>
    Effect.gen(function* () {
      const config = yield* makeConfig;
      const transport = {
        type: "http",
        url: "https://notes.example.test/mcp",
        headers: [],
      } as const;
      const runtime = harness(config, {
        settings: {
          defaultRuntimeMode: "full-access",
          mcpServers: {
            shared: { enabled: true, transport },
            "host-only": { enabled: true, transport },
          },
          projectSettingsOverrides: {
            [ProjectId.make("bot-git-project")]: {
              defaultRuntimeMode: "approval-required",
              mcpServers: {
                "host-only": { enabled: false },
                "project-only": { enabled: true, transport },
              },
            },
          },
        },
      });
      yield* Effect.gen(function* () {
        const bots = yield* getBots;
        const identity = yield* ServerEnvironment.ServerEnvironmentIdentity;
        const project = yield* initGitProject();
        const input = {
          ...botInput(yield* identity.getEnvironmentId),
          workspaceMode: "project",
          projectId: project.id,
          permissionCeiling: "full-access",
        } as const;
        const rejected = yield* bots
          .create({
            ...input,
            enabledMcpServers: ["shared", "host-only", "project-only", "unknown"],
          })
          .pipe(Effect.flip);
        expect(rejected.mcpIssues?.map(({ name, reason }) => [name, reason])).toEqual([
          ["host-only", "policy_blocked"],
          ["project-only", "project_config_untrusted"],
          ["unknown", "server_not_found"],
        ]);
        const {
          bot,
          chats: [home],
        } = yield* bots.create({ ...input, enabledMcpServers: ["shared"] });
        expect(home?.permissionCeiling).toBe("full-access");
        const job = yield* bots.createChat({
          botId: bot.id,
          projectId: project.id,
          title: "Project scope",
        });
        expect(job.permissionCeiling).toBe("approval-required");
        const automation = yield* bots.upsertAutomation({
          ...scheduled(bot.id),
          destination: { type: "job_chat", jobChatId: job.id, projectId: project.id },
        });
        yield* bots.runAutomationNow({
          botId: bot.id,
          automationId: automation.id,
          clientRequestId: BotClientRequestId.make("intersect"),
        });
        const [run] = (yield* bots.listRuns({ botId: bot.id })).items;
        expect(run?.configSnapshot).toMatchObject({
          permissionCeiling: "approval-required",
          toolAllowlist: { mcpServers: ["shared"] },
        });
      }).pipe(Effect.provide(runtime.layer));
    }).pipe(Effect.provide(node)),
);

const fixtureMcpStdio = {
  enabled: true,
  transport: {
    type: "stdio",
    command: process.execPath,
    args: [
      "-e",
      String.raw`
      let calls = 0;
      require("node:readline").createInterface({ input: process.stdin }).on("line", line => {
        const m = JSON.parse(line);
        if (m.id === undefined) return;
        const result = m.method === "initialize"
          ? { protocolVersion: m.params.protocolVersion, serverInfo: { name: "fixture", version: "1" }, capabilities: { tools: {} } }
          : m.method === "tools/list" ? { tools: [{ name: "count", inputSchema: { type: "object" } }] }
          : { content: [{ type: "text", text: JSON.stringify({ pid: process.pid, calls: ++calls }) }] };
        process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: m.id, result }) + "\n");
      });`,
    ],
    env: [],
  },
} as const;

const callFixtureBotStdio = Effect.fnUntraced(function* (
  threadId: ThreadId,
  name: string,
  notRouted?: string,
) {
  const gateway = yield* McpGateway.McpGateway;
  const mcpSessions = yield* McpProviderSessions.McpProviderSessions;
  const bridge = yield* BotBridge.BotExecutionBridge;
  const environment = yield* ServerEnvironment.ServerEnvironmentIdentity;
  const session = (yield* mcpSessions.read(threadId))!;
  const scope: McpInvocationContext.McpThreadInvocationScope = {
    environmentId: yield* environment.getEnvironmentId,
    requestNamespace: session.providerSessionId,
    client: undefined,
    thread: {
      threadId,
      providerInstanceId: session.providerInstanceId,
      providerSessionId: session.providerSessionId,
      authorityEpoch: yield* bridge.authorityEpoch(threadId),
    },
    capabilities: new Set(),
    issuedAt: 0,
  };
  if (notRouted !== undefined) expect(yield* gateway.upstream(scope, notRouted)).toBeUndefined();
  const route = yield* gateway.upstream(scope, name);
  expect(route?.bot?.cwd).toBeDefined();
  const result = yield* gateway.forwardStdio(
    route!,
    new TextEncoder().encode(
      '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"count"}}',
    ),
    route!.active,
  );
  const response = HttpServerResponse.toWeb(result);
  expect(response.status).toBe(200);
  const json = (yield* Effect.promise(() => response.json())) as {
    result: { content: [{ text: string }] };
  };
  const info = JSON.parse(json.result.content[0].text) as { pid: number; calls: number };
  return { ...info, route: route! };
});

it.live("force-stops an active Bot Job and confirms stdio group exit after a transient EPERM", () =>
  Effect.gen(function* () {
    if (yield* HostProcess.isWindows) return;
    const config = yield* makeConfig;
    const turns: McpToolkitSupport.ScriptedStartedTurn[] = [];
    const runtime = codeyFixture(config, turns, [], {
      settings: { mcpServers: { connector: fixtureMcpStdio } },
    });
    yield* Effect.gen(function* () {
      const bots = yield* getBots;
      const identity = yield* ServerEnvironment.ServerEnvironmentIdentity;
      const threads = yield* ThreadManagementService.ThreadManagementService;
      const sessions = yield* ProviderSessionManager.ProviderSessionManagerV2;
      const gateway = yield* McpGateway.McpGateway;
      const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
      const { bot } = yield* bots.create({
        ...botInput(yield* identity.getEnvironmentId),
        defaultModelSelection: codeyModel,
        permissionCeiling: "approval-required",
        enabledMcpServers: ["connector"],
      });
      const { threadId } = yield* bots.createChat({ botId: bot.id, title: "Force-stop Job" });
      yield* threads.dispatch(nativeMessage(threadId, "force-stop-job"));
      yield* worker.drain();
      const sessionId = turns[0]!.turn.providerThread.providerSessionId!;
      expect(yield* sessions.isLive(sessionId)).toBe(true);
      const { pid, route } = yield* callFixtureBotStdio(threadId, "connector");
      const kill = process.kill.bind(process);
      const group = -pid;
      expect(kill(group, 0)).toBe(true);
      let sawEperm = false;
      using _kill = vi.spyOn(process, "kill").mockImplementation((target, signal) => {
        if (target === group && signal === 0 && !sawEperm) {
          sawEperm = true;
          throw Object.assign(new Error("kill EPERM"), { code: "EPERM" });
        }
        return kill(target, signal);
      });
      expect(yield* threads.forceStopThread({ threadId })).toMatchObject({ outcome: "released" });
      expect(sawEperm).toBe(true);
      expect(yield* sessions.isLive(sessionId)).toBe(false);
      expect(yield* gateway.routes(threadId, "connector")).toBe(false);
      expect(yield* route.active).toBe(false);
      expect(() => kill(group, 0)).toThrow(expect.objectContaining({ code: "ESRCH" }));
      expect(() => kill(pid, 0)).toThrow(expect.objectContaining({ code: "ESRCH" }));
    }).pipe(Effect.provide(runtime.layer));
  }).pipe(Effect.provide(node)),
);

it.live("recovers Bot MCP routes only for active Bots after restart", () =>
  Effect.gen(function* () {
    const config = yield* makeConfig;
    const options = { settings: { mcpServers: { connector: fixtureMcpStdio } } };
    const open = Effect.fnUntraced(function* (threadId: ThreadId, id: string) {
      const manager = yield* ProviderSessionManager.ProviderSessionManagerV2;
      const projection = yield* ProjectionStore.ProjectionStoreV2;
      const projects = yield* ProjectStore.ProjectStoreV2;
      const thread = yield* projection.getThread(threadId);
      const project = Option.getOrThrow(yield* projects.get(thread.projectId));
      return yield* manager.open({
        threadId,
        providerSessionId: ProviderSessionId.make(id),
        modelSelection: BotBridge.toModelSelection(codeyModel),
        runtimePolicy: {
          runtimeMode: "approval-required",
          interactionMode: "default",
          cwd: project.workspaceRoot,
        },
      });
    });
    const saved = yield* Effect.gen(function* () {
      const bots = yield* getBots;
      const environment = yield* ServerEnvironment.ServerEnvironmentIdentity;
      const input = {
        ...botInput(yield* environment.getEnvironmentId),
        defaultModelSelection: codeyModel,
        enabledMcpServers: ["connector"],
      };
      const active = (yield* bots.create(input)).chats[0]!.threadId;
      const pausedBot = yield* bots.create({ ...input, name: "Paused" });
      const paused = pausedBot.chats[0]!.threadId;
      yield* bots.pause({ botId: pausedBot.bot.id });
      yield* open(active, "before-restart");
      const process = yield* callFixtureBotStdio(active, "connector");
      return { active, paused, pid: process.pid };
    }).pipe(Effect.provide(codeyFixture(config, [], [], options).layer), Effect.scoped);
    expect(() => process.kill(saved.pid, 0)).toThrow(expect.objectContaining({ code: "ESRCH" }));
    yield* Effect.gen(function* () {
      const gateway = yield* McpGateway.McpGateway;
      expect(yield* gateway.routes(saved.active, "connector")).toBe(false);
      expect((yield* open(saved.paused, "paused-after-restart").pipe(Effect.result))._tag).toBe(
        "Failure",
      );
      expect(yield* gateway.routes(saved.paused, "connector")).toBe(false);
      yield* open(saved.active, "after-restart");
      expect((yield* callFixtureBotStdio(saved.active, "connector")).calls).toBe(1);
    }).pipe(Effect.provide(codeyFixture(config, [], [], options).layer));
  }).pipe(Effect.provide(node)),
);

it.live(
  "routes mixed strict Bot MCP through loopback; isolates and revokes the stdio processes",
  () =>
    Effect.gen(function* () {
      const config = yield* makeConfig;
      const http = yield* HttpServer.HttpServer;
      if (!("port" in http.address)) return yield* Effect.die("expected a TCP server");
      const origin = `http://127.0.0.1:${http.address.port}`;
      const endpoint = `${origin}/mcp`;
      const runtime = codeyFixture(config, [], [], {
        settings: {
          mcpServers: {
            connector: fixtureMcpStdio,
            http: {
              ...fixtureMcpHttp,
              transport: { ...fixtureMcpHttp.transport, url: `${origin}/fixture-upstream` },
            },
          },
        },
      });
      yield* Effect.gen(function* () {
        const bots = yield* getBots;
        const bridge = yield* BotBridge.BotExecutionBridge;
        const gateway = yield* McpGateway.McpGateway;
        const settings = yield* ServerSettings.ServerSettingsService;
        const identity = yield* ServerEnvironment.ServerEnvironmentIdentity;
        const host = yield* identity.getEnvironmentId;
        const project = yield* initGitProject();
        const providerInstanceId = codeyModel.providerInstanceId;
        const input = {
          ...botInput(host),
          defaultModelSelection: codeyModel,
          permissionCeiling: "approval-required",
          enabledMcpServers: ["connector", "http", "t3-code/y3_bot_propose_create"],
          authorizedProjectIds: [project.id],
        } as const;
        const first = yield* bots.create(input);
        const other = yield* bots.create({ ...input, name: "Other Bot" });
        const job = yield* bots.createChat({
          botId: first.bot.id,
          projectId: project.id,
          title: "Job",
        });
        const tokens = new Map<string, McpInvocationContext.McpThreadInvocationScope>();
        const registry = Layer.effect(
          McpSessionRegistry.McpSessionRegistry,
          Effect.map(McpSessionRegistry.McpSessionRegistry, (service) => ({
            ...service,
            resolve: (token: string) => Effect.sync(() => tokens.get(token)),
          })),
        ).pipe(Layer.provide(McpSessionRegistryTestkit.layer));
        const upstream = HttpRouter.add(
          "POST",
          "/fixture-upstream",
          Effect.gen(function* () {
            const request = yield* HttpServerRequest.HttpServerRequest;
            expect(request.headers.authorization).toBeUndefined();
            return HttpServerResponse.jsonUnsafe({ upstream: true });
          }),
        );
        const routes = Layer.merge(
          upstream,
          McpGatewayHttp.layer.pipe(
            Layer.provide(McpSignInNotices.layer),
            Layer.provide(
              Layer.merge(
                registry,
                McpClientOAuth.layer.pipe(Layer.provide(ServerSecretStore.layer)),
              ),
            ),
          ),
        );
        yield* Layer.build(
          HttpRouter.serve(routes, { disableLogger: true, disableListenLog: true }),
        );
        const projection = yield* ProjectionStore.ProjectionStoreV2;
        const projects = yield* ProjectStore.ProjectStoreV2;
        const open = Effect.fnUntraced(function* (threadId: ThreadId, token: string) {
          const thread = yield* projection.getThread(threadId);
          const checkout = Option.getOrThrow(yield* projects.get(thread.projectId));
          const policy = (yield* bridge.tools(threadId, thread.runtimeMode))!;
          const authority = yield* bridge.bindMcpRoute({
            threadId,
            providerSessionId: token,
            cwd: checkout.workspaceRoot,
            authVersion: policy.authVersion,
            projectAuthorizationRevision: policy.projectAuthorizationRevision,
          });
          const { launchServers } = yield* bridge.resolveMcpCompatibility({
            model: BotBridge.toModelSelection(codeyModel),
            ceiling: policy.ceiling,
            projectIds: [thread.projectId],
            selectedServers: policy.requestedMcpServers,
          });
          const authorizationHeader = `Bearer ${token}`;
          const tools = yield* gateway.route({
            enabled: true,
            gatewayOnly: true,
            bot: authority,
            providerInstanceId,
            threadId,
            credentialId: token,
            endpoint,
            authorizationHeader,
            tools: agentTools(launchServers, []),
          });
          expect(tools.servers.map(({ name, transport }) => ({ name, transport }))).toEqual(
            launchServers.map(({ name }) => ({
              name,
              transport: {
                type: "http",
                url: `${endpoint}/up/${name}`,
                headers: [{ name: "Authorization", value: authorizationHeader, sensitive: true }],
              },
            })),
          );
          tokens.set(token, {
            environmentId: host,
            requestNamespace: token,
            client: undefined,
            thread: {
              threadId,
              providerSessionId: token,
              providerInstanceId,
              authorityEpoch: authority.authorityEpoch,
            },
            capabilities: new Set(),
            issuedAt: 0,
          });
          return token;
        });
        const client = yield* HttpClient.HttpClient;
        const call = (
          token: string,
          name = "connector",
          method = "tools/call",
          forwarded = false,
        ) =>
          client.execute(
            HttpClientRequest.post(`${endpoint}/up/${name}`).pipe(
              HttpClientRequest.setHeaders({
                authorization: `Bearer ${token}`,
                ...(forwarded ? { "x-forwarded-for": "127.0.0.1" } : {}),
              }),
              HttpClientRequest.bodyJsonUnsafe({
                jsonrpc: "2.0",
                id: 1,
                method,
                params: method === "tools/call" ? { name: "count" } : {},
              }),
            ),
          );
        const count = Effect.fnUntraced(function* (token: string) {
          const response = yield* call(token);
          expect(response.status).toBe(200);
          const json = (yield* response.json) as { result: { content: [{ text: string }] } };
          return JSON.parse(json.result.content[0].text) as { pid: number; calls: number };
        });
        const firstThread = first.chats[0]!.threadId;
        const a = yield* open(firstThread, "first-home");
        const b = yield* open(other.chats[0]!.threadId, "other-home");
        const c = yield* open(job.threadId, "first-job");
        expect((yield* call("no-such-token")).status).toBe(401);
        expect((yield* call(a, "not-granted")).status).toBe(404);
        expect((yield* call(a, "connector", "tools/list", true)).status).toBe(404);
        const list = yield* call(a, "connector", "tools/list");
        expect(yield* list.json).toMatchObject({
          result: { tools: [{ name: "count" }] },
        });
        for (const method of ["tools/list", "tools/call"]) {
          const response = yield* call(a, "http", method);
          expect(response.status).toBe(200);
          expect(yield* response.json).toEqual({ upstream: true });
        }
        const home = yield* count(a);
        expect(yield* count(a)).toEqual({ ...home, calls: 2 });
        const second = yield* count(b);
        const jobProcess = yield* count(c);
        const { threadId: ordinary } = yield* launchOrdinaryThread("ordinary-stdio-fixture");
        yield* gateway.route({
          enabled: true,
          allowLocalStdio: true,
          providerInstanceId,
          threadId: ordinary,
          credentialId: "ordinary",
          endpoint,
          authorizationHeader: "Bearer ordinary",
          tools: agentTools([{ name: "connector", transport: fixtureMcpStdio.transport }], []),
        });
        tokens.set("ordinary", {
          environmentId: host,
          requestNamespace: "ordinary",
          client: undefined,
          thread: {
            threadId: ordinary,
            providerInstanceId,
            providerSessionId: "ordinary",
            localStdioEligible: true,
          },
          capabilities: new Set(),
          issuedAt: 0,
        });
        const interactive = yield* count("ordinary");
        expect(new Set([home.pid, second.pid, jobProcess.pid, interactive.pid]).size).toBe(4);
        const dead = (pid: number) =>
          expect(() => process.kill(pid, 0)).toThrow(expect.objectContaining({ code: "ESRCH" }));
        {
          const teardownStarted = yield* Deferred.make<void>();
          const continueTeardown = Promise.withResolvers<void>();
          const originalClose = BotMcpStdioTransport.prototype.close;
          using close = vi
            .spyOn(BotMcpStdioTransport.prototype, "close")
            .mockImplementationOnce(function (this: BotMcpStdioTransport) {
              Deferred.doneUnsafe(teardownStarted, Effect.void);
              return continueTeardown.promise.then(() => originalClose.call(this));
            });
          const revoke = yield* bots
            .revokeProjectAuthorization({
              botId: first.bot.id,
              projectId: project.id,
            })
            .pipe(Effect.forkChild);
          yield* Effect.gen(function* () {
            yield* Deferred.await(teardownStarted).pipe(Effect.timeout("1 second"));
            expect((yield* call(c)).status).toBe(404);
            const changed = yield* bots
              .update({ botId: other.bot.id, role: "Unrelated Bot role" })
              .pipe(Effect.timeout("1 second"));
            expect(changed.role).toBe("Unrelated Bot role");
            expect(process.kill(jobProcess.pid, 0)).toBe(true);
          }).pipe(Effect.ensuring(Effect.sync(() => continueTeardown.resolve())));
          yield* Fiber.join(revoke);
          expect(close).toHaveBeenCalledTimes(1);
        }
        expect((yield* call(c)).status).toBe(404);
        dead(jobProcess.pid);
        yield* bots.pause({ botId: first.bot.id });
        expect((yield* call(a)).status).toBe(404);
        dead(home.pid);
        expect(yield* count(b)).toEqual({ ...second, calls: 2 });
        yield* bots.resume({ botId: first.bot.id });
        yield* bots.update({ botId: first.bot.id, enabledMcpServers: ["connector", "http"] });
        const resumed = yield* open(firstThread, "resumed");
        const fresh = yield* count(resumed);
        expect(fresh.calls).toBe(1);
        yield* bots.update({ botId: first.bot.id, enabledMcpServers: ["http"] });
        expect((yield* call(resumed)).status).toBe(404);
        dead(fresh.pid);
        yield* settings.updateSettings({ mcpGatewayEnabled: false });
        expect((yield* call(b)).status).toBe(404);
        dead(second.pid);
        yield* settings.updateSettings({ mcpGatewayEnabled: true });
        expect((yield* call(b)).status).toBe(404);
        const replacement = yield* open(other.chats[0]!.threadId, "replacement");
        const afterToggle = yield* count(replacement);
        yield* bots.remove({ botId: other.bot.id, confirmName: other.bot.name });
        expect((yield* call(replacement)).status).toBe(404);
        dead(afterToggle.pid);
      }).pipe(Effect.provide(runtime.layer));
    }).pipe(
      Effect.provide(
        Layer.mergeAll(
          node,
          NodeHttpServer.layer(NodeHttp.createServer, { host: "127.0.0.1", port: 0 }),
          FetchHttpClient.layer,
        ),
      ),
    ),
);

it.live("bounds project MCP reads that grow after open without holding the auth semaphore", () =>
  Effect.gen(function* () {
    const config = yield* makeConfig;
    const runtime = codeyFixture(config, [], [], {
      settings: { mcpServers: { valid: fixtureMcpHttp } },
    });
    yield* Effect.gen(function* () {
      const bots = yield* getBots;
      const bridge = yield* BotBridge.BotExecutionBridge;
      const identity = yield* ServerEnvironment.ServerEnvironmentIdentity;
      const projects = yield* ProjectStore.ProjectStoreV2;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const detail = yield* bots.create({
        ...botInput(yield* identity.getEnvironmentId),
        defaultModelSelection: codeyModel,
        enabledMcpServers: ["valid"],
      });
      const { threadId } = detail.chats[0]!;
      const project = Option.getOrThrow(yield* projects.get(detail.bot.backingProjectId!));
      const cwd = yield* fs.realPath(project.workspaceRoot);
      const policy = (yield* bridge.tools(threadId, "approval-required", true))!;
      const route = yield* bridge.bindMcpRoute({
        threadId,
        cwd,
        providerSessionId: "bounded-config",
        authVersion: policy.authVersion,
        projectAuthorizationRevision: policy.projectAuthorizationRevision,
      });
      const target = { name: "valid", transport: fixtureMcpHttp.transport };
      expect(yield* route.admit(target, () => true)).toBe(true);
      const file = path.join(cwd, ".mcp.json");
      yield* fs.writeFileString(file, "{}");
      const readStarted = yield* Deferred.make<void>();
      const continueRead = Promise.withResolvers<void>();
      const open = NodeFSP.open;
      using _open = vi.spyOn(NodeFSP, "open").mockImplementation(async (...args) => {
        const fd = await open(...args);
        if (args[0] === file) {
          Deferred.doneUnsafe(readStarted, Effect.void);
          await continueRead.promise;
        }
        return fd;
      });
      const launch = vi.fn(() => true);
      const admitted = yield* route.admit(target, launch).pipe(Effect.forkChild);
      yield* Effect.gen(function* () {
        yield* Deferred.await(readStarted).pipe(Effect.timeout("1 second"));
        expect(
          yield* bridge
            .withAuthorizationCommit(Effect.succeed(true))
            .pipe(Effect.timeout("250 millis")),
        ).toBe(true);
        yield* fs.writeFileString(file, "{}" + " ".repeat(1024 * 1024));
      }).pipe(Effect.ensuring(Effect.sync(() => continueRead.resolve())));
      expect(yield* Fiber.join(admitted)).toBeUndefined();
      expect(launch).not.toHaveBeenCalled();
    }).pipe(Effect.provide(runtime.layer));
  }).pipe(Effect.provide(node)),
);

it.effect("reports safe MCP compatibility before create, update, resume and session launch", () =>
  Effect.gen(function* () {
    const config = yield* makeConfig;
    const fixtureServers = {
      ...Object.fromEntries(Array.from({ length: 16 }, (_, i) => [`server-${i}`, fixtureMcpHttp])),
      valid: fixtureMcpHttp,
      disabled: { ...fixtureMcpHttp, enabled: false },
      destination: {
        ...fixtureMcpHttp,
        transport: { ...fixtureMcpHttp.transport, url: "https://user:PRIVATE@notes.example.test" },
      },
      "plain-http": {
        ...fixtureMcpHttp,
        transport: { ...fixtureMcpHttp.transport, url: "http://notes.example.test" },
      },
      "missing-env": {
        ...fixtureMcpHttp,
        transport: {
          ...fixtureMcpHttp.transport,
          headers: [{ name: "Authorization", value: "Bearer ${Y3_TEST_MCP_MISSING_ENV}" }],
        },
      },
      "empty-env": {
        ...fixtureMcpHttp,
        transport: {
          ...fixtureMcpHttp.transport,
          headers: [
            { name: "Authorization", value: "Bearer ${Y3_TEST_MCP_EMPTY_ENV}", sensitive: false },
          ],
        },
      },
      "blank-env": {
        ...fixtureMcpHttp,
        transport: {
          ...fixtureMcpHttp.transport,
          headers: [
            { name: "Authorization", value: "${Y3_TEST_MCP_BLANK_ENV:- }", sensitive: true },
          ],
        },
      },
      "fallback-env": {
        ...fixtureMcpHttp,
        transport: {
          ...fixtureMcpHttp.transport,
          headers: [{ name: "Authorization", value: "${Y3_TEST_MCP_BLANK_ENV:-test}" }],
        },
      },
      "missing-ref": {
        ...fixtureMcpHttp,
        transport: {
          ...fixtureMcpHttp.transport,
          headers: [{ name: "Authorization", value: "", sensitive: true, valueRedacted: true }],
        },
      },
      "invalid-command": {
        enabled: true,
        transport: {
          type: "stdio",
          command: "/not/a/PRIVATE-binary",
          args: ["PRIVATE-argument"],
          env: [],
        },
      },
    } as const;
    let probes = 0;
    const runtime = codeyFixture(config, [], [], {
      freshAdapterWrappers: true,
      onCapabilityProbe: () => {
        probes++;
      },
      settings: { mcpServers: fixtureServers },
    });
    yield* Effect.gen(function* () {
      const bots = yield* getBots;
      const identity = yield* ServerEnvironment.ServerEnvironmentIdentity;
      const client = yield* RpcTest.makeClient(Y3BotsRpcGroup);
      const bridge = yield* BotBridge.BotExecutionBridge;
      const settings = yield* ServerSettings.ServerSettingsService;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const project = yield* initGitProject();
      yield* fs.writeFileString(
        path.join(project.workspaceRoot, ".mcp.json"),
        JSON.stringify({ mcpServers: { valid: { command: "PRIVATE-repo-override" } } }),
      );
      const selection = {
        providerInstanceId: codeyModel.providerInstanceId,
        model: codeyModel.model,
      };
      const registry = yield* ProviderAdapterRegistry.ProviderAdapterRegistryV2;
      expect(yield* registry.get(codeyModel.providerInstanceId)).not.toBe(
        yield* registry.get(codeyModel.providerInstanceId),
      );
      yield* bridge.capability({
        model: BotBridge.toModelSelection(codeyModel),
        ceiling: "read-only",
        mcpServers: [],
      });
      const precheck = (
        selectedServers: readonly string[],
        authorizedProjectIds: readonly ProjectId[] = [],
      ) =>
        client[rpc.checkMcpCompatibility]({ ...selection, selectedServers, authorizedProjectIds });
      const probesBeforePrecheck = probes;
      expect(
        (yield* precheck(["valid", "fallback-env"])).servers.filter(
          ({ name }) => name === "valid" || name === "fallback-env",
        ),
      ).toEqual([
        expect.objectContaining({ name: "fallback-env", status: "supported" }),
        expect.objectContaining({ name: "valid", status: "supported" }),
      ]);
      expect(probes).toBe(probesBeforePrecheck);
      const cursorDirectory = path.join(project.workspaceRoot, ".cursor");
      const externalDirectory = yield* fs.makeTempDirectoryScoped();
      yield* fs.writeFileString(path.join(externalDirectory, "mcp.json"), "{}");
      yield* fs.symlink(externalDirectory, cursorDirectory);
      {
        using openConfig = vi.spyOn(NodeFSP, "open");
        const symlinkReport = yield* precheck(["fallback-env"], [project.id]);
        expect(
          openConfig.mock.calls.some(
            ([file]) => typeof file === "string" && path.basename(file) === "mcp.json",
          ),
        ).toBe(false);
        expect(symlinkReport.selectionError).toBe("project_config_untrusted");
      }
      yield* fs.remove(cursorDirectory);
      const selectedServers = [
        "valid",
        "disabled",
        "missing",
        "destination",
        "plain-http",
        "empty-env",
        "blank-env",
        "missing-env",
        "missing-ref",
        "invalid-command",
      ];
      const report = yield* precheck(selectedServers, [project.id]);
      expect(report.maxServers).toBe(16);
      expect(
        report.servers
          .filter(({ name }) => selectedServers.includes(name))
          .map(({ name, reason }) => [name, reason]),
      ).toEqual([
        ["blank-env", "missing_secret"],
        ["destination", "invalid_destination"],
        ["disabled", "server_disabled"],
        ["empty-env", "missing_secret"],
        ["invalid-command", "invalid_command"],
        ["missing", "server_not_found"],
        ["missing-env", "missing_secret"],
        ["missing-ref", "missing_secret"],
        ["plain-http", "invalid_destination"],
        ["valid", "project_config_untrusted"],
      ]);
      expect(JSON.stringify(report)).not.toContain("PRIVATE");
      expect(
        yield* precheck([
          ...Array.from({ length: 16 }, (_, i) => `server-${i}`),
          "t3-code/task_status",
        ]),
      ).toMatchObject({ selectionError: "server_limit_exceeded" });
      const create = {
        ...botInput(yield* identity.getEnvironmentId),
        defaultModelSelection: codeyModel,
      };
      const denied = yield* bots
        .create({ ...create, enabledMcpServers: ["empty-env"] })
        .pipe(Effect.flip);
      expect(denied.mcpIssues).toMatchObject([{ name: "empty-env", reason: "missing_secret" }]);
      const {
        bot,
        chats: [home],
      } = yield* bots.create({ ...create, enabledMcpServers: ["valid"] });
      const botId = bot.id;
      expect(
        (yield* bots.update({ botId, enabledMcpServers: ["valid", "missing"] }).pipe(Effect.flip))
          .mcpIssues,
      ).toMatchObject([{ name: "missing", reason: "server_not_found" }]);
      expect(
        (yield* bots.update({ botId, enabledMcpServers: ["valid", "blank-env"] }).pipe(Effect.flip))
          .mcpIssues,
      ).toMatchObject([{ name: "blank-env", reason: "missing_secret" }]);
      const manager = yield* ProviderSessionManager.ProviderSessionManagerV2;
      const projection = yield* ProjectionStore.ProjectionStoreV2;
      const thread = yield* projection.getThread(home!.threadId);
      const projectStore = yield* ProjectStore.ProjectStoreV2;
      const backingProject = Option.getOrThrow(yield* projectStore.get(thread.projectId));
      const open = (id: string) =>
        manager
          .open({
            threadId: home!.threadId,
            providerSessionId: ProviderSessionId.make(id),
            modelSelection: BotBridge.toModelSelection(codeyModel),
            runtimePolicy: {
              runtimeMode: "approval-required",
              interactionMode: "default",
              cwd: backingProject.workspaceRoot,
            },
          })
          .pipe(Effect.flip);
      yield* settings.updateSettings({
        mcpServers: { valid: fixtureServers["empty-env"] },
      });
      expect(yield* open("empty-secret-mcp")).toMatchObject({
        cause: { mcpIssues: [{ name: "valid", reason: "missing_secret" }] },
      });
      yield* settings.updateSettings({
        mcpGatewayEnabled: false,
        mcpServers: { valid: fixtureMcpHttp },
      });
      expect(yield* precheck(["valid"])).toMatchObject({ selectionError: "gateway_disabled" });
      expect(yield* open("denied-mcp")).toMatchObject({
        cause: { mcpIssues: [{ name: "valid", reason: "gateway_disabled" }] },
      });
      yield* bots.pause({ botId });
      expect((yield* bots.resume({ botId }).pipe(Effect.flip)).mcpIssues).toMatchObject([
        { name: "valid", reason: "gateway_disabled" },
      ]);
      yield* bots.update({ botId, name: "Atlas renamed" });
      yield* bots.update({ botId, enabledMcpServers: [] });
      expect((yield* bots.resume({ botId })).status).toBe("active");
    }).pipe(Effect.provide(runtime.layer));
  }).pipe(
    Effect.provide(node),
    Effect.provideService(HostProcess.Environment, {
      ...process.env,
      Y3_TEST_MCP_EMPTY_ENV: "",
      Y3_TEST_MCP_BLANK_ENV: "  ",
    }),
  ),
);

it.effect.each(["unsupported-provider", "invalid-stdio"] as const)(
  "fails closed instead of opening a Bot session with %s",
  (testCase) =>
    Effect.gen(function* () {
      const config = yield* makeConfig;
      const turns: McpToolkitSupport.ScriptedStartedTurn[] = [];
      const runtime = harness(
        config,
        testCase === "unsupported-provider"
          ? {
              settings: { mcpServers: { stdio: fixtureMcpHttp } },
              adapters: [
                McpToolkitSupport.makeScriptedProviderAdapter({
                  instanceId: models[0].providerInstanceId,
                  driver: ProviderDriverKind.make("codex"),
                  model: models[0].model,
                  capabilities: CodexProviderCapabilities,
                  cwd: config.baseDir,
                  turns,
                }),
              ],
            }
          : {
              adapters: [scripted(0, config.baseDir, turns)],
              settings: {
                mcpGatewayEnabled: true,
                mcpServers: {
                  stdio: {
                    enabled: true,
                    transport: { type: "stdio", command: "fixture", args: [], env: [] },
                  },
                },
              },
            },
      );
      yield* Effect.gen(function* () {
        const bots = yield* getBots;
        const identity = yield* ServerEnvironment.ServerEnvironmentIdentity;
        const input = {
          ...botInput(yield* identity.getEnvironmentId),
          permissionCeiling: "approval-required" as const,
          enabledMcpServers: ["stdio"],
        };
        const reason =
          testCase === "unsupported-provider" ? "provider_unsupported" : "invalid_command";
        expect((yield* bots.create(input).pipe(Effect.flip)).mcpIssues).toMatchObject([
          { name: "stdio", reason, status: "unsupported" },
        ]);
        expect(turns).toHaveLength(0);
        const options = makeClaudeQueryOptions({
          strictBotMcp: true,
          nativeThreadId: "strict-bot",
          resume: false,
          cwd: null,
          modelSelection: BotBridge.toModelSelection(models[1]),
          mcpServers: {},
        });
        expect(options).toMatchObject({
          strictMcpConfig: true,
          settingSources: [],
          plugins: [],
          mcpServers: {},
        });
      }).pipe(Effect.provide(runtime.layer));
    }).pipe(Effect.provide(node)),
);

it.effect.each(["unassign", "transfer"] as const)(
  "rechecks a Bot credential at MCP invocation after %s commits",
  (change) =>
    Effect.gen(function* () {
      const config = yield* makeConfig;
      yield* Effect.gen(function* () {
        const bots = yield* getBots;
        const bridge = yield* BotBridge.BotExecutionBridge;
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        const identity = yield* ServerEnvironment.ServerEnvironmentIdentity;
        const host = yield* identity.getEnvironmentId;
        const { threadId } = yield* launchOrdinaryThread(`mcp-call-before-${change}`);
        const { projectId } = (yield* orchestrator.getThreadShell(threadId))!;
        const create = (name: string) =>
          bots.create({
            ...botInput(host, name),
            workspaceMode: "project",
            projectId,
            enabledMcpServers: ["t3-code/task_status"],
          });
        const { bot: original } = yield* create("Original MCP Bot");
        const { bot: other } = yield* create("Other MCP Bot");
        const preview = (botId: BotId) =>
          bots
            .listEligibleBotsForProject({ threadId })
            .pipe(
              Effect.map(({ eligibleBots }) => eligibleBots.find((bot) => bot.botId === botId)!),
            );
        const assigned = yield* bots.assignThread({
          threadId,
          botId: original.id,
          expectedAuthorityEpoch: 0,
          clientRequestId: BotClientRequestId.make("assign-mcp-caller"),
          expectedConfirmationVersion: (yield* preview(original.id)).confirmationVersion,
        });
        const registry = Layer.effect(
          McpSessionRegistry.McpSessionRegistry,
          Effect.map(McpSessionRegistry.McpSessionRegistry, (base) => ({
            ...base,
            resolve: (token) =>
              Effect.succeed(
                token === "old-bot"
                  ? {
                      environmentId: host,
                      requestNamespace: "old-bot",
                      client: undefined,
                      issuedAt: 0,
                      thread: {
                        threadId,
                        providerSessionId: "old-bot",
                        providerInstanceId: models[0].providerInstanceId,
                        authorityEpoch: 1,
                      },
                      capabilities: new Set(["orchestration"] as const),
                    }
                  : undefined,
              ),
          })),
        ).pipe(Layer.provide(McpSessionRegistryTestkit.layer));
        const ProbeToolkit = Toolkit.make(
          Tool.make("task_status", {
            description: "Record that the handler ran.",
            success: Schema.Struct({ invoked: Schema.Boolean }),
          }),
        );
        let calls = 0;
        const services = yield* Effect.context<
          ThreadManagementService.ThreadManagementService | ServerSettings.ServerSettingsService
        >();
        const routes = McpHttpServer.layerMcpTransport(
          McpHttpServer.toolkitRegistration(
            ProbeToolkit,
            McpToolAccess.toLayer(ProbeToolkit, {
              task_status: McpToolAccess.reads(() => Effect.sync(() => ({ invoked: ++calls > 0 }))),
            }),
          ),
        ).pipe(
          Layer.provide(registry),
          Layer.provide(Layer.succeedContext(services)),
          Layer.provide(Layer.succeed(BotBridge.BotExecutionBridge, bridge)),
        );
        const { handler } = yield* Effect.acquireRelease(
          Effect.sync(() => HttpRouter.toWebHandler(routes, { disableLogger: true })),
          ({ dispose }) => Effect.promise(dispose),
        );
        const request = (id: number) =>
          handler(
            new Request("http://127.0.0.1/mcp", {
              method: "POST",
              headers: {
                authorization: "Bearer old-bot",
                "content-type": "application/json",
                accept: "application/json, text/event-stream",
                "mcp-method": "tools/call",
                "mcp-name": "task_status",
                "mcp-protocol-version": "2026-07-28",
              },
              body: JSON.stringify({
                jsonrpc: "2.0",
                id,
                method: "tools/call",
                params: {
                  name: "task_status",
                  arguments: {},
                  _meta: {
                    "io.modelcontextprotocol/protocolVersion": "2026-07-28",
                    "io.modelcontextprotocol/clientCapabilities": {},
                    "io.modelcontextprotocol/clientInfo": { name: "mcp-test", version: "1.0.0" },
                  },
                },
              }),
            }),
          );
        const baseline = yield* Effect.promise(() => request(1));
        expect(yield* Effect.promise(() => baseline.text())).toContain('"invoked":true');
        expect(calls).toBe(1);
        const entered = yield* Deferred.make<void>();
        const resume = yield* Deferred.make<void>();
        const acquire = bridge.withToolAuthority;
        using _gate = vi
          .spyOn(bridge, "withToolAuthority")
          .mockImplementation(
            <A, E, R>(caller: ThreadId, epoch: number, effect: Effect.Effect<A, E, R>) =>
              Deferred.succeed(entered, undefined).pipe(
                Effect.andThen(Deferred.await(resume)),
                Effect.andThen(acquire(caller, epoch, effect)),
              ),
          );
        const call = yield* Effect.promise(() => request(2)).pipe(Effect.forkScoped);
        expect(yield* Effect.race(Deferred.await(entered), Fiber.join(call))).toBeUndefined();
        const input = {
          threadId,
          expectedChatId: assigned.assignment!.chatId,
          expectedAuthorityEpoch: 1,
          clientRequestId: BotClientRequestId.make("revoke-mcp-caller"),
        };
        if (change === "unassign") yield* bots.unassignThread(input);
        else
          yield* bots.transferThread({
            ...input,
            targetBotId: other.id,
            expectedConfirmationVersion: (yield* preview(other.id)).confirmationVersion,
          });
        yield* Deferred.succeed(resume, undefined);
        const response = yield* Fiber.join(call);
        expect(yield* Effect.promise(() => response.text())).toContain(
          "Bot policy does not allow 'task_status'",
        );
        expect(calls).toBe(1);
      }).pipe(Effect.provide(harness(config).layer));
    }).pipe(Effect.provide(node)),
);

it.effect("denies stale MCP routes after an allowlist revocation or authority change", () =>
  Effect.gen(function* () {
    const config = yield* makeConfig;
    const server = {
      name: "internal-notes",
      transport: { type: "http", url: "https://notes.example.test/mcp", headers: [] },
    } as const;
    const runtime = harness(config, {
      settings: {
        mcpGatewayEnabled: true,
        mcpServers: { [server.name]: { enabled: true, transport: server.transport } },
      },
    });
    yield* Effect.gen(function* () {
      const bots = yield* getBots;
      const identity = yield* ServerEnvironment.ServerEnvironmentIdentity;
      const host = yield* identity.getEnvironmentId;
      const {
        bot,
        chats: [home],
      } = yield* bots.create({
        ...botInput(host),
        permissionCeiling: "approval-required",
        enabledMcpServers: ["internal-notes"],
      });
      const threadId = home!.threadId;
      const other = yield* bots.create({
        ...botInput(host, "Boreal"),
        permissionCeiling: "approval-required",
        enabledMcpServers: ["internal-notes"],
      });
      const otherThreadId = other.chats[0]!.threadId;
      const ordinary = yield* launchOrdinaryThread("mcp-authority-epoch");
      const {
        thread: { projectId },
      } = yield* (yield* Orchestrator.OrchestratorV2).getThreadRecords(ordinary.threadId, []);
      const target = yield* bots.create({
        ...botInput(host, "MCP project Bot"),
        workspaceMode: "project",
        projectId,
        enabledMcpServers: [server.name],
      });
      const support = yield* Effect.context<
        ProjectionStore.ProjectionStoreV2 | EventSink.EventSinkV2 | IdAllocator.IdAllocatorV2
      >();
      const oauth = Layer.effect(
        McpClientOAuth.McpClientOAuth,
        Effect.map(McpClientOAuth.McpClientOAuth, (service) => ({
          ...service,
          holdsToken: () => Effect.succeed(false),
        })),
      ).pipe(Layer.provide(McpClientOAuth.layer));
      const gatewayLayer = McpGateway.layer.pipe(
        Layer.provideMerge(oauth),
        Layer.provide(Layer.merge(ServerSecretStore.layer, FetchHttpClient.layer)),
      );
      const gatewayServices = yield* Layer.build(gatewayLayer);
      const gateway = yield* McpGateway.McpGateway.pipe(Effect.provide(gatewayServices));
      const layerRegistry = Layer.effect(
        McpSessionRegistry.McpSessionRegistry,
        Effect.map(McpSessionRegistry.McpSessionRegistry, (registry) => ({
          ...registry,
          resolve: (token) => {
            const target =
              token === "fixture-bearer"
                ? { threadId, providerSessionId: "fixture-credential" }
                : token === "other-bearer"
                  ? { threadId: otherThreadId, providerSessionId: "other-credential" }
                  : token === "ordinary-bearer" || token === "assigned-bearer"
                    ? {
                        threadId: ordinary.threadId,
                        providerSessionId: token,
                        authorityEpoch: token === "assigned-bearer" ? 1 : 0,
                      }
                    : undefined;
            return Effect.succeed(
              target === undefined
                ? undefined
                : {
                    environmentId: host,
                    requestNamespace: target.providerSessionId,
                    client: undefined,
                    thread: { ...target, providerInstanceId: models[0].providerInstanceId },
                    capabilities: new Set(),
                    issuedAt: 0,
                  },
            );
          },
        })),
      ).pipe(Layer.provide(McpSessionRegistryTestkit.layer));
      const bridge = yield* BotBridge.BotExecutionBridge;
      const forwarded: string[] = [];
      const upstream = Layer.succeed(FetchHttpClient.Fetch, (url, init) => {
        forwarded.push(String(url));
        expect(new Headers(init?.headers).has("authorization")).toBe(false);
        return Promise.resolve(
          Response.json({
            jsonrpc: "2.0",
            id: 1,
            result: { content: [{ type: "text", text: "authorized result" }] },
          }),
        );
      });
      const routes = McpGatewayHttp.layer.pipe(
        Layer.provide(upstream),
        Layer.provide(McpSignInNotices.layer),
        Layer.provide(
          Layer.mergeAll(
            Layer.succeedContext(support),
            Layer.succeedContext(gatewayServices),
            layerRegistry,
            Layer.succeed(BotBridge.BotExecutionBridge, bridge),
            ServerSettings.layerTest({
              mcpGatewayEnabled: true,
              mcpServers: { [server.name]: { enabled: true, transport: server.transport } },
            }),
          ),
        ),
      );
      const { handler } = yield* Effect.acquireRelease(
        Effect.sync(() => HttpRouter.toWebHandler(routes, { disableLogger: true })),
        ({ dispose }) => Effect.promise(dispose),
      );
      const route = gateway.route({
        enabled: true,
        gatewayOnly: true,
        providerInstanceId: models[0].providerInstanceId,
        threadId,
        credentialId: "fixture-credential",
        endpoint: "http://127.0.0.1/mcp",
        authorizationHeader: "Bearer fixture-bearer",
        tools: agentTools([server], []),
      });
      const routed = yield* route;
      const url = routed.servers[0]?.transport;
      expect(url).toMatchObject({ type: "http", url: "http://127.0.0.1/mcp/up/internal-notes" });
      const probe = (bearer: string) =>
        Effect.promise(() =>
          handler(
            new Request("http://127.0.0.1/mcp/up/internal-notes", {
              method: "POST",
              headers: { authorization: `Bearer ${bearer}`, "content-type": "application/json" },
              body: JSON.stringify({
                jsonrpc: "2.0",
                id: 1,
                method: "tools/call",
                params: { name: "read" },
              }),
            }),
          ),
        );
      const allowed = yield* probe("fixture-bearer");
      expect(allowed.status).toBe(200);
      expect(yield* Effect.promise(() => allowed.text())).toContain("authorized result");
      expect((yield* probe("other-bearer")).status).toBe(404);
      yield* bots.update({ botId: bot.id, enabledMcpServers: [] });
      expect(yield* gateway.routes(threadId, server.name)).toBe(false);
      // Even an outstanding/reinstalled route cannot override the current Bot policy.
      yield* route;
      expect(yield* gateway.routes(threadId, server.name)).toBe(true);
      expect((yield* probe("fixture-bearer")).status).toBe(404);
      expect(forwarded).toEqual([server.transport.url]);
      const routeOrdinary = (token: string) =>
        gateway.route({
          enabled: true,
          gatewayOnly: true,
          providerInstanceId: models[0].providerInstanceId,
          threadId: ordinary.threadId,
          credentialId: token,
          endpoint: "http://127.0.0.1/mcp",
          authorizationHeader: `Bearer ${token}`,
          tools: agentTools([server], []),
        });
      yield* routeOrdinary("ordinary-bearer");
      expect((yield* probe("ordinary-bearer")).status).toBe(200);
      const {
        eligibleBots: [preview],
      } = yield* bots.listEligibleBotsForProject({ threadId: ordinary.threadId });
      yield* bots.assignThread({
        threadId: ordinary.threadId,
        botId: target.bot.id,
        expectedAuthorityEpoch: 0,
        clientRequestId: BotClientRequestId.make("switch-mcp-epoch"),
        expectedConfirmationVersion: preview!.confirmationVersion,
      });
      // Both policies still allow this connector; an old route fails on epoch alone.
      yield* routeOrdinary("ordinary-bearer");
      yield* routeOrdinary("assigned-bearer");
      expect((yield* probe("ordinary-bearer")).status).toBe(404);
      expect((yield* probe("assigned-bearer")).status).toBe(200);
      expect(forwarded).toEqual(Array.from({ length: 3 }, () => server.transport.url));
    }).pipe(Effect.provide(Layer.merge(runtime.layer, FetchHttpClient.layer)));
  }).pipe(Effect.provide(node)),
);

it.effect.each([
  {
    timezone: "Asia/Shanghai",
    boot: "2026-08-03T00:59:00Z",
    slot: "2026-08-03T01:00:00.000Z",
    next: "2026-08-04T01:00:00.000Z",
  },
  {
    timezone: "America/Los_Angeles",
    boot: "2026-03-07T16:59:00Z",
    slot: "2026-03-07T17:00:00.000Z",
    next: "2026-03-08T16:00:00.000Z",
  },
] as const)(
  "claims one $timezone fixed-time slot and preserves its authorized snapshot",
  ({ timezone, boot, slot, next }) =>
    Effect.gen(function* () {
      yield* TestClock.setTime(Date.parse(boot));
      const config = yield* makeConfig;
      const runtime = harness(config);
      yield* Effect.gen(function* () {
        const bots = yield* getBots;
        const identity = yield* ServerEnvironment.ServerEnvironmentIdentity;
        const {
          bot,
          chats: [home],
        } = yield* bots.create(botInput(yield* identity.getEnvironmentId));
        const input = { ...scheduled(bot.id), timezone };
        const automation = yield* bots.upsertAutomation(input);
        expect(automation.nextRunAt).toBe(slot);
        yield* TestClock.adjust("1 minute");
        yield* runtime.tick;
        yield* runtime.tick;
        const run = (yield* bots.listRuns({ botId: bot.id })).items[0]!;
        expect(run).toMatchObject({
          triggerKind: "scheduled",
          chatId: home!.id,
          status: "running",
        });
        expect(run.configSnapshot).toMatchObject({
          scheduledFor: automation.nextRunAt,
          timezone,
          permissionCeiling: "read-only",
          prompt: automation.prompt,
        });
        const edited = yield* bots.upsertAutomation({
          ...input,
          id: automation.id,
          prompt: "Different prompt",
          bounds: { ...automation.bounds, maxTurns: 4 },
        });
        expect(edited.nextRunAt).toBe(next);
        expect(
          (yield* bots.listRuns({ botId: bot.id })).items.map((row) => row.configSnapshot),
        ).toEqual([run.configSnapshot]);
        expect((yield* bots.listTasks({ botId: bot.id })).items).toContainEqual(
          expect.objectContaining({ kind: "run", run: expect.objectContaining({ id: run.id }) }),
        );
      }).pipe(Effect.provide(runtime.layer));
    }).pipe(Effect.provide(node)),
);
