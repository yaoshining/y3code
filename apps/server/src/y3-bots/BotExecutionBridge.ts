import {
  BotClientRequestId,
  BotOccurrenceId,
  BotRunId,
  BotWorkerId,
  BOT_BACKING_PROJECT_PREFIX,
  Y3BotsError,
  isBotBackingProjectId,
  type BotChat,
  type BotChatId,
  type BotModelSelection,
  type BotMcpRuntimeServerStatus,
  type BotPermissionCeiling,
  type BotRecord,
  type BotEffectiveAccessScope,
} from "@t3tools/contracts/y3Bots";
import {
  type BotProviderAuthState,
  type BotProviderCapabilityReason,
  type BotProviderCapabilities,
  type CodeyBotProtocol,
  selectCodeyBotProtocol,
  supportsCodeyBotHostAccess,
} from "@t3tools/contracts/botProviderCapabilities";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import {
  type ServerSettings as ServerSettingsValue,
  ServerSettingsError,
} from "@t3tools/contracts/settings";
import {
  ThreadId,
  type CommandId,
  MessageId,
  type ProjectId,
  type RunId,
} from "@t3tools/contracts/baseSchemas";
import { isRuntimeModeAbove, type RuntimeMode } from "@t3tools/contracts/providerPolicy";
import type {
  OrchestrationV2ConversationMessage,
  OrchestrationV2Run,
  OrchestrationV2Subagent,
  OrchestrationV2ServerCommand,
  OrchestrationV2DomainEvent,
} from "@t3tools/contracts/orchestrationV2";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import { derive } from "@t3tools/provider-core/server/IdAllocator";
import {
  evaluateBotProviderCapability,
  intersectBotToolAllowlist,
  isExternalBotMcp,
  narrowerBotCeiling as narrowerCeiling,
} from "@t3tools/y3-bots/permissions";
import * as Option from "effect/Option";
import * as PubSub from "effect/PubSub";
import * as Ref from "effect/Ref";
import * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as McpGateway from "../mcp/McpGateway.ts";
import * as NodeUtil from "node:util";
import * as McpSessionRegistry from "../mcp/McpSessionRegistry.ts";
import { botMcpCompatibilityError, makeBotMcpCompatibility } from "./BotMcpCompatibility.ts";
import * as ServerSettings from "../serverSettings.ts";
import { modelSelectionsEqual } from "@t3tools/shared/model";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as DateTime from "effect/DateTime";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import type { ProviderAdapter } from "@t3tools/provider-core/server/ProviderAdapter";
import * as ServerConfig from "../config.ts";
import * as ProviderAdapterRegistry from "../orchestration-v2/ProviderAdapterRegistry.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import {
  coordinatorToolNames,
  jobProgressToolName,
  jobHostRequestToolName,
  makePermissionResolver,
} from "./BotPermissions.ts";
import { jobExecutionClosed } from "./BotStore.ts";
import * as EffectOutbox from "../orchestration-v2/EffectOutbox.ts";
import * as BotJobStore from "./BotJobStore.ts";
import * as BotJobHostGrants from "./BotJobHostGrants.ts";
import { botHomeCoordinationPrompt } from "./BotHomeCoordinationPrompt.ts";
import { resolveNativeBotRun } from "./BotRunAttribution.ts";
import * as BotMemory from "./BotMemory.ts";
import { makeRunStore } from "./BotRunStore.ts";
import * as BotStore from "./BotStore.ts";
import fenceNonDrainReceipts from "./migrations/024_FenceNonDrainReceipts.ts";
import * as BotThreadReferences from "./BotThreadReferences.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import { collectComposerContextReferences } from "@t3tools/shared/composerContextReferences";
import { directoryIdentity } from "./BotDeletionPaths.ts";
import { makeWorkerStore, type StoredBotWorker } from "./BotWorkerStore.ts";

export const BOT_THREAD_PREFIX = "y3-bot-";
export const BOT_WORKER_THREAD_PREFIX = `${BOT_THREAD_PREFIX}worker-`;
export const isBotThread = (id: ThreadId) => id.startsWith(BOT_THREAD_PREFIX);

export const toModelSelection = (model: BotModelSelection): ModelSelection => ({
  instanceId: model.providerInstanceId,
  model: model.model,
  ...(model.options === undefined ? {} : { options: model.options }),
});

const unknownBotCapabilities: BotProviderCapabilities = {
  readOnlySandbox: "unknown",
  mcpIsolation: "unknown",
  skillsIsolation: "unknown",
};
export const readBotCapabilities = (
  adapter: Pick<ProviderAdapter["Service"], "botCapabilities"> | undefined,
  provider?: Pick<ServerProvider, "auth"> & Partial<Pick<ServerProvider, "driver">>,
) =>
  (adapter?.botCapabilities ?? Effect.succeed(unknownBotCapabilities)).pipe(
    Effect.map((capabilities): BotProviderCapabilities => ({
      ...capabilities,
      hostAccess:
        (provider?.driver === undefined || provider.driver === "codey") &&
        supportsCodeyBotHostAccess(capabilities)
          ? "supported"
          : "unsupported",
      ...(capabilities.authState !== "network_error" && provider?.auth.status === "unauthenticated"
        ? { authState: "unauthenticated" as const }
        : {}),
    })),
  );

type PermissionResolver = Effect.Success<typeof makePermissionResolver>;
const disabledError = new Y3BotsError({ code: "disabled" });

export const BotDispatch = Context.Reference<boolean>("t3/y3-bots/BotDispatch", {
  defaultValue: () => false,
});

export const BotThreadLaunch = Context.Reference<
  | {
      readonly threadId: ThreadId;
      readonly commandId: CommandId;
      readonly record: Effect.Effect<void, Y3BotsError>;
    }
  | undefined
>("t3/y3-bots/BotThreadLaunch", { defaultValue: () => undefined });

export const BotHomeModelSync = Context.Reference<typeof BotThreadLaunch.Service>(
  "t3/y3-bots/BotHomeModelSync",
  { defaultValue: () => undefined },
);

type MessageDispatch = Extract<OrchestrationV2ServerCommand, { type: "message.dispatch" }>;
type WithHomeMessageDispatch = <A, E, R>(
  command: MessageDispatch,
  dispatch: Effect.Effect<A, E, R>,
) => Effect.Effect<A, E | Y3BotsError, R>;
type HomeMessageDispatchWrapper = <A, E, R>(
  threadId: ThreadId,
  check: Check<void>,
  dispatch: Effect.Effect<A, E, R>,
  prepareHome: boolean,
) => Effect.Effect<A, E | Y3BotsError, R>;

// Stamped at the authorized client entry point; the wire cannot supply this key.
export const NativeBotDispatch = Symbol("NativeBotDispatch");
const PreparedBotWorkspace = Symbol("PreparedBotWorkspace");
export const bindPreparedBotWorkspace = <
  C extends Extract<OrchestrationV2ServerCommand, { type: "thread.metadata.update" }>,
>(
  command: C,
) => ({ ...command, [PreparedBotWorkspace]: true as const });
const BotMessageAdmission = Symbol("BotMessageAdmission");
const ThreadAuthorityAdmission = Symbol("ThreadAuthorityAdmission");
type BotCommand = OrchestrationV2ServerCommand & {
  readonly [NativeBotDispatch]?: true;
  readonly [PreparedBotWorkspace]?: true;
  readonly [ThreadAuthorityAdmission]?: ReadonlyMap<ThreadId, number>;
  readonly [BotMessageAdmission]?: {
    readonly chatId: BotChat["id"];
    readonly authVersion: number;
    readonly accessScopeEpoch: number;
    readonly revocationGeneration: number;
    readonly workerId?: BotWorkerId;
    readonly policy?: Policy;
  };
};

const isOwnerWorkerMessage = (
  message: Pick<OrchestrationV2ConversationMessage, "createdBy" | "senderThreadId"> | undefined,
) => message?.createdBy === "user" && message.senderThreadId === undefined;

type WorkerReportControls = ProjectionStore.ProjectionRecords<
  "runs" | "messages" | "subagents" | "providerThreads" | "turnItems"
>;

const workerIsActive = (worker: StoredBotWorker) =>
  worker.status === "running" || worker.status === "needs_you" || worker.status === "queued";

type Policy = Effect.Success<ReturnType<PermissionResolver>> & {
  readonly effectiveAccessScope: Extract<
    BotEffectiveAccessScope,
    "workspace" | "host" | "plan_workspace_readonly"
  >;
  readonly accessScopeEpoch: number;
  readonly jobHostRunId?: RunId;
  readonly jobHostExpiresAt?: string;
  readonly interactionMode: "plan" | "default";
};
export type RuntimeResponseAuthority = {
  readonly chatId: BotChatId;
  readonly generation: number;
  readonly permissionEpoch: number;
};
type Check<A> = Effect.Effect<A, Y3BotsError>;
type McpCompatibilityResolver = Effect.Success<typeof makeBotMcpCompatibility>;
type McpCompatibilityInput = Omit<
  Parameters<McpCompatibilityResolver>[0],
  "settings" | "gatewayAvailable" | "providerSupported" | "codey"
> & {
  readonly model?: Pick<ModelSelection, "instanceId" | "model">;
  readonly ceiling: BotPermissionCeiling;
  readonly hostAccess?: boolean;
};
const disabledMcpCompatibility = () => Effect.fail(disabledError);
interface ExecutionBridge {
  readonly jobHostBootId: string;
  readonly mcpRuntimeChanges: Stream.Stream<ThreadId>;
  readonly mcpRuntimeStatus: (
    threadId: ThreadId,
  ) => Effect.Effect<ReadonlyArray<BotMcpRuntimeServerStatus>>;
  readonly reportMcpRuntimeStatus: (
    threadId: ThreadId,
    status: Omit<BotMcpRuntimeServerStatus, "checkedAt">,
  ) => Effect.Effect<void>;
  readonly clearMcpRuntimeStatus: (threadId: ThreadId, serverName?: string) => Effect.Effect<void>;
  readonly registerHomeMessageDispatch: (
    wrap: HomeMessageDispatchWrapper,
  ) => Effect.Effect<void, never, Scope.Scope>;
  readonly withHomeMessageDispatch: WithHomeMessageDispatch;
  readonly checkHomeMessageIntake: (command: MessageDispatch) => Check<void>;
  readonly withAuthorizationCommit: <A, E, R>(
    effect: Effect.Effect<A, E, R>,
  ) => Effect.Effect<A, E, R>;
  readonly authorizeApprovalSend: <A, E>(
    scope: Scope.Scope,
    check: Effect.Effect<A, E>,
  ) => Effect.Effect<A, E>;
  readonly skillPins: BotStore.BotStore["Service"]["skillPins"];
  readonly ownsThread: (threadId: ThreadId) => Check<boolean>;
  readonly allowsAutomaticTitle: (threadId: ThreadId) => Check<boolean>;
  readonly isHomeChat: (threadId: ThreadId) => Check<boolean>;
  readonly authorityEpoch: (threadId: ThreadId) => Check<number>;
  readonly permissionEpoch: (threadId: ThreadId) => Check<number>;
  readonly runtimeResponseAuthority: (
    threadId: ThreadId,
  ) => Check<RuntimeResponseAuthority | undefined>;
  readonly recordMessageResponseAuthority: (
    threadId: ThreadId,
    messageId: MessageId,
    authority: RuntimeResponseAuthority,
  ) => Check<void>;
  readonly assertMessageDeliveryAuthority: (
    threadId: ThreadId,
    messageId: MessageId,
  ) => Check<void>;
  readonly markMessageDelivered: (messageId: MessageId) => Check<void>;
  readonly expireJobHostGrant: (threadId: ThreadId, runId: RunId) => Check<void>;
  readonly codeyProcess: BotStore.BotStore["Service"]["codeyProcess"];
  readonly recordCodeyProcess: BotStore.BotStore["Service"]["recordCodeyProcess"];
  readonly forgetCodeyProcess: BotStore.BotStore["Service"]["forgetCodeyProcess"];
  readonly withToolAuthority: <A, E, R>(
    threadId: ThreadId,
    epoch: number,
    effect: Effect.Effect<A, E, R>,
    credentialIsCurrent?: Effect.Effect<boolean>,
  ) => Effect.Effect<A, E | Y3BotsError, R>;
  readonly hasActiveToolCall: (threadId: ThreadId) => boolean;
  readonly isThreadDeleted: (threadId: ThreadId) => Check<boolean>;
  readonly assertThreadWritable: (threadId: ThreadId) => Check<void>;
  readonly assertWorkspaceActionAllowed: (input: WorkspaceAction) => Check<void>;
  readonly assertChatScope: (bot: BotRecord, chat: BotChat) => Check<void>;
  readonly homeWakeupSource: (
    bot: BotRecord,
    chatId: BotChatId,
    authority?: BotJobStore.HomeWakeupSourceAuthority,
  ) => Check<BotStore.StoredBotChat | undefined>;
  readonly verifyJobHostRoute: (chat: BotChat) => Check<void>;
  readonly permissions: PermissionResolver;
  readonly beforeThreadMutation: (
    command: OrchestrationV2ServerCommand,
    cascadeIds?: readonly ThreadId[],
  ) => Check<void>;
  readonly authStateChanges: Stream.Stream<ProviderInstanceId>;
  readonly supportsHostAccess: (instanceId: ProviderInstanceId) => Effect.Effect<boolean>;
  readonly capability: (input: {
    readonly model: ModelSelection;
    readonly ceiling: BotPermissionCeiling;
    readonly requestedCeiling?: BotPermissionCeiling;
    readonly hostAccess?: boolean;
    readonly passive?: boolean;
    readonly mcpServers: readonly string[];
  }) => Effect.Effect<"supported" | BotProviderCapabilityReason>;
  readonly resolveMcpCompatibility: (input: McpCompatibilityInput) => Check<
    Effect.Success<ReturnType<McpCompatibilityResolver>> & {
      readonly isCurrent: Check<boolean>;
    }
  >;
  readonly bindMcpRoute: (input: {
    readonly threadId: ThreadId;
    readonly providerSessionId: string;
    readonly cwd: string | null;
    readonly authVersion: number;
    readonly projectAuthorizationRevision: string | null;
  }) => Check<McpGateway.BotMcpRouteAuthority>;
  readonly requireCapability: (
    input: Parameters<ExecutionBridge["capability"]>[0] & { readonly botId?: BotRecord["id"] },
  ) => Check<CodeyBotProtocol | undefined>;
  readonly checkAcceptanceTurn: (input: {
    readonly threadId: ThreadId;
    readonly messageId: MessageId;
    readonly runtimeMode: RuntimeMode;
  }) => Effect.Effect<void, Y3BotsError>;
  readonly beforeTurn: (input: {
    readonly threadId: ThreadId;
    readonly messageId: MessageId;
    readonly modelSelection: ModelSelection;
    readonly runtimeMode: RuntimeMode;
    readonly message?: Pick<
      OrchestrationV2ConversationMessage,
      "createdBy" | "creationSource" | "senderThreadId" | "delegatedCompletion"
    >;
    readonly run?: OrchestrationV2Run;
    readonly completionParentRunId?: RunId;
    readonly continuing?: boolean;
  }) => Check<Policy | undefined>;
  readonly context: (threadId: ThreadId, text: string) => Check<string>;
  readonly tools: (
    threadId: ThreadId,
    runtimeMode: RuntimeMode,
    gatewayAdmission?: true,
  ) => Check<
    | (Policy & {
        readonly authVersion: number;
        readonly projectAuthorizationRevision: string | null;
        readonly botId: BotRecord["id"];
      })
    | undefined
  >;
  readonly beforeDispatch: (command: BotCommand) => Check<OrchestrationV2ServerCommand>;
  readonly projectHomeMessage: (
    input: Pick<OrchestrationV2ConversationMessage, "threadId" | "id" | "text" | "context">,
  ) => Check<string | undefined>;
  readonly onWorkspacePrepared: (
    threadId: ThreadId,
    events: readonly OrchestrationV2DomainEvent[],
  ) => Check<void>;
  readonly onMessageAccepted: (
    command: Extract<BotCommand, { type: "message.dispatch" }>,
    events: readonly OrchestrationV2DomainEvent[],
  ) => Check<void>;
  readonly skipsDelegatedFollowup: (threadId: ThreadId) => Check<boolean>;
  readonly workerReportControls: <A extends WorkerReportControls>(
    threadId: ThreadId,
    controls: A,
  ) => Effect.Effect<A, ProjectionStore.ProjectionStoreV2Error>;
  readonly reserveWorker: (input: {
    readonly threadId: ThreadId;
    readonly parentRun: OrchestrationV2Run;
    readonly projectId: ProjectId;
    readonly clientRequestId: string;
    readonly commandId: CommandId;
    readonly title: string;
    readonly modelSelection: ModelSelection;
    readonly runtimeMode: RuntimeMode;
    readonly parentRuntimeMode: RuntimeMode;
  }) => Check<{ readonly row: StoredBotWorker; readonly runtimeMode: RuntimeMode } | undefined>;
  readonly recordWorker: (
    row: StoredBotWorker,
    task: OrchestrationV2Subagent | null,
  ) => Effect.Effect<void, Y3BotsError>;
}

const protectedCommands: ReadonlySet<OrchestrationV2ServerCommand["type"]> = new Set([
  "thread.archive",
  "thread.unarchive",
  "thread.delete",
  "thread.workspace.move",
  "thread.project.adopt-folder",
  "thread.runtime-mode.set",
  "thread.interaction-mode.set",
  "thread.model-selection.set",
  "thread.tool-overrides.set",
  "provider.switch",
  "message.dispatch",
  "queued-run.edit",
  "queued-run.start",
  "queued-message.promote-to-steer",
  "queue.resume",
  "prepared-run.retry",
  "thread.fork",
  "thread.merge_back",
  "checkpoint.rollback",
  "delegated_task.request",
  "thread.guest-share.open",
]);

const protectedThreads = (command: BotCommand): readonly ThreadId[] => {
  if (command.type === "thread.fork" || command.type === "thread.merge_back")
    return [command.sourceThreadId, command.targetThreadId];
  if (command.type === "thread.metadata.update")
    return command.worktreePath !== undefined ||
      (command[NativeBotDispatch] === true &&
        (command.branch !== undefined ||
          command.continuation !== undefined ||
          command.limitRecovery !== undefined))
      ? [command.threadId]
      : [];
  if (command.type === "runtime-request.respond")
    return command[NativeBotDispatch] === true || command.expectedAuthorityEpoch !== undefined
      ? [command.threadId]
      : [];
  if (!protectedCommands.has(command.type)) return [];
  return [
    ...("threadId" in command ? [command.threadId] : []),
    ...("parentThreadId" in command ? [command.parentThreadId] : []),
  ];
};

const mutationThreads = (command: BotCommand): readonly ThreadId[] => {
  if ("sourceThreadId" in command && "targetThreadId" in command)
    return [command.sourceThreadId, command.targetThreadId];
  return [
    ...("threadId" in command ? [command.threadId] : []),
    ...("parentThreadId" in command ? [command.parentThreadId] : []),
  ];
};

const expectedEpoch = (command: BotCommand) =>
  command.type === "message.dispatch" || command.type === "runtime-request.respond"
    ? (command.expectedAuthorityEpoch ?? (command[NativeBotDispatch] === true ? 0 : undefined))
    : undefined;

const assertAuthorityEpoch = Effect.fn("BotExecutionBridge.assertAuthorityEpoch")(function* (
  readEpoch: ExecutionBridge["authorityEpoch"],
  threadId: ThreadId,
  expected: number,
) {
  if ((yield* readEpoch(threadId)) !== expected)
    return yield* new Y3BotsError({ code: "conflict", detail: "Thread authority changed." });
});

const admitAuthority = Effect.fn("BotExecutionBridge.admitAuthority")(function* (
  readEpoch: ExecutionBridge["authorityEpoch"],
  input: BotCommand,
) {
  const epochs = new Map<ThreadId, number>();
  const expected = expectedEpoch(input);
  for (const threadId of protectedThreads(input)) {
    const epoch = yield* readEpoch(threadId);
    if (expected !== undefined && expected !== epoch)
      return yield* new Y3BotsError({ code: "conflict", detail: "Thread authority changed." });
    epochs.set(threadId, epoch);
  }
  return { ...input, [ThreadAuthorityAdmission]: epochs };
});

const checkAuthorityCommit = Effect.fn("BotExecutionBridge.checkAuthorityCommit")(function* (
  readEpoch: ExecutionBridge["authorityEpoch"],
  command: BotCommand,
  missingAdmission: (threadId: ThreadId) => Check<void>,
) {
  for (const threadId of protectedThreads(command)) {
    const expected = command[ThreadAuthorityAdmission]?.get(threadId) ?? expectedEpoch(command);
    if (expected === undefined) yield* missingAdmission(threadId);
    else yield* assertAuthorityEpoch(readEpoch, threadId, expected);
  }
});

const homeExpectations = (command: BotCommand): command is BotCommand & MessageDispatch =>
  command.type === "message.dispatch" &&
  (command.expectedAccessScopeEpoch !== undefined || command.expectedInteractionMode !== undefined);
const invalidHomeExpectations = () =>
  new Y3BotsError({
    code: "invalid_input",
    detail: "Home authorization expectations can only be sent to Bot Home.",
  });
const rejectHomeExpectations = (command: BotCommand) =>
  homeExpectations(command) ? Effect.fail(invalidHomeExpectations()) : Effect.void;
const zeroEpoch = () => Effect.succeed(0);
const disabled: ExecutionBridge = {
  jobHostBootId: "",
  registerHomeMessageDispatch: () => Effect.void,
  withHomeMessageDispatch: (_command, dispatch) => dispatch,
  checkHomeMessageIntake: rejectHomeExpectations,
  withAuthorizationCommit: (effect) => effect,
  authorizeApprovalSend: (_scope, check) => check,
  mcpRuntimeChanges: Stream.empty,
  mcpRuntimeStatus: () => Effect.succeed([]),
  reportMcpRuntimeStatus: () => Effect.void,
  clearMcpRuntimeStatus: () => Effect.void,
  skillPins: () => Effect.succeed([]),
  ownsThread: () => Effect.succeed(false),
  allowsAutomaticTitle: () => Effect.succeed(true),
  isHomeChat: () => Effect.succeed(false),
  authorityEpoch: zeroEpoch,
  permissionEpoch: zeroEpoch,
  runtimeResponseAuthority: () => Effect.undefined,
  recordMessageResponseAuthority: () => Effect.fail(disabledError),
  assertMessageDeliveryAuthority: () => Effect.void,
  markMessageDelivered: () => Effect.void,
  expireJobHostGrant: () => Effect.void,
  codeyProcess: () => Effect.undefined,
  recordCodeyProcess: () => Effect.fail(disabledError),
  forgetCodeyProcess: () => Effect.fail(disabledError),
  withToolAuthority: (threadId, epoch, effect) =>
    assertAuthorityEpoch(zeroEpoch, threadId, epoch).pipe(Effect.andThen(effect)),
  hasActiveToolCall: () => false,
  isThreadDeleted: () => Effect.succeed(false),
  assertThreadWritable: () => Effect.void,
  assertWorkspaceActionAllowed: () => Effect.void,
  assertChatScope: () => Effect.fail(disabledError),
  homeWakeupSource: () => Effect.undefined,
  verifyJobHostRoute: () => Effect.fail(disabledError),
  permissions: () => Effect.fail(disabledError),
  beforeThreadMutation: (command) =>
    rejectHomeExpectations(command).pipe(
      Effect.andThen(checkAuthorityCommit(zeroEpoch, command, () => Effect.void)),
    ),
  authStateChanges: Stream.empty,
  capability: () => Effect.succeed("provider_unavailable"),
  requireCapability: () => Effect.fail(disabledError),
  supportsHostAccess: () => Effect.succeed(false),
  resolveMcpCompatibility: disabledMcpCompatibility,
  bindMcpRoute: disabledMcpCompatibility,
  checkAcceptanceTurn: ({ messageId }) =>
    messageId.startsWith(BotThreadReferences.acceptanceMessagePrefix)
      ? Effect.fail(disabledError)
      : Effect.void,
  beforeTurn: () => Effect.undefined,
  onMessageAccepted: () => Effect.void,
  projectHomeMessage: () => Effect.undefined,
  onWorkspacePrepared: () => Effect.void,
  context: () => Effect.succeed(""),
  tools: () => Effect.undefined,
  beforeDispatch: (command) =>
    rejectHomeExpectations(command).pipe(Effect.andThen(admitAuthority(zeroEpoch, command))),
  skipsDelegatedFollowup: () => Effect.succeed(false),
  workerReportControls: (_threadId, controls) => Effect.succeed(controls),
  reserveWorker: () => Effect.undefined,
  recordWorker: () => Effect.fail(disabledError),
};

export const BotExecutionBridge = Context.Reference<ExecutionBridge>(
  "t3/y3-bots/BotExecutionBridge",
  { defaultValue: () => disabled },
);

type WorkspaceAction = {
  readonly action: "editor" | "git" | "scripts" | "terminal" | "move" | "task-folder";
  readonly threadId?: ThreadId | undefined;
  readonly projectId?: ProjectId | undefined;
  readonly cwd?: string | null | undefined;
  readonly targetPath?: string | null | undefined;
};
const workspaceDenied = (detail: string) => new Y3BotsError({ code: "forbidden", detail });
const makeWorkspacePathGuard = Effect.gen(function* () {
  const path = yield* Path.Path;
  const fs = yield* FileSystem.FileSystem;
  const { baseDir } = yield* ServerConfig.ServerConfig;
  const canonical = Effect.fn("BotExecutionBridge.canonicalWorkspacePath")(function* (cwd: string) {
    let current = path.resolve(cwd);
    const missing: string[] = [];
    for (;;) {
      const resolved = yield* fs
        .realPath(current)
        .pipe(
          Effect.catch((error) =>
            error.reason._tag === "NotFound"
              ? Effect.undefined
              : Effect.fail(workspaceDenied("Workspace path could not be verified.")),
          ),
        );
      if (resolved !== undefined) return path.join(resolved, ...missing.toReversed());
      const parent = path.dirname(current);
      if (parent === current)
        return yield* workspaceDenied("Workspace path could not be verified.");
      missing.push(path.basename(current));
      current = parent;
    }
  });
  const inside = (root: string, candidate: string) => {
    const relative = path.relative(root, candidate);
    return (
      relative === "" ||
      (!path.isAbsolute(relative) && relative !== ".." && !relative.startsWith(`..${path.sep}`))
    );
  };
  const privateRoots = [
    path.resolve(baseDir, "bots"),
    path.resolve(baseDir, ".bot-deletion-quarantine"),
  ];
  const isPrivate = Effect.fn("BotExecutionBridge.isPrivateWorkspacePath")(function* (cwd: string) {
    if (privateRoots.some((root) => inside(root, path.resolve(cwd)))) return true;
    const target = yield* canonical(cwd);
    for (const root of privateRoots) if (inside(yield* canonical(root), target)) return true;
    return false;
  });
  const samePath = Effect.fn("BotExecutionBridge.sameWorkspacePath")(function* (
    a: string,
    b: string,
  ) {
    const [left, right] = yield* Effect.all([fs.realPath(a), fs.realPath(b)]).pipe(
      Effect.mapError(() => workspaceDenied("Bot workspace checkout is unavailable.")),
    );
    return left === right;
  });
  return { canonical, inside, isPrivate, samePath };
});
const make = Effect.gen(function* () {
  const store = yield* BotStore.BotStore;
  const runs = yield* makeRunStore;
  const jobs = yield* BotJobStore.make;
  const outbox = yield* EffectOutbox.EffectOutboxV2;
  const hostGrants = yield* BotJobHostGrants.make;
  const references = yield* BotThreadReferences.make;
  const identity = yield* ServerEnvironment.ServerEnvironmentIdentity;
  const workers = yield* makeWorkerStore;
  const random = yield* SecureRandom.SecureRandom;
  const jobHostBootId = yield* random.uuidV4();
  const memory = yield* BotMemory.BotMemory;
  const providers = yield* ProviderRegistry.ProviderRegistry;
  const projection = yield* ProjectionStore.ProjectionStoreV2;
  const permissions = yield* makePermissionResolver;
  const projects = yield* ProjectStore.ProjectStoreV2;
  const { canonical, inside, isPrivate, samePath } = yield* makeWorkspacePathGuard;
  const sql = yield* SqlClient.SqlClient;
  const fs = yield* FileSystem.FileSystem;
  const checkoutIdentity = Effect.fnUntraced(
    function* (checkout: string) {
      const info = yield* fs.lstat(checkout);
      if (info.type !== "Directory") return null;
      const real = yield* fs.realPath(checkout);
      return yield* Effect.try({
        try: () => directoryIdentity(real, real),
        catch: () => workspaceDenied("Bot worker checkout could not be verified."),
      });
    },
    Effect.mapError(() => workspaceDenied("Bot worker checkout could not be verified.")),
  );
  const adapters = yield* ProviderAdapterRegistry.ProviderAdapterRegistryV2;
  const settings = yield* ServerSettings.ServerSettingsService;
  const { settingsPath } = yield* ServerConfig.ServerConfig;
  const gateway = yield* Effect.serviceOption(McpGateway.McpGateway);
  const mcpRegistry = yield* Effect.serviceOption(McpSessionRegistry.McpSessionRegistry);
  const gatewayAvailable =
    Option.isSome(gateway) && Option.getOrUndefined(mcpRegistry)?.botGatewayEndpoint !== undefined;
  const resolveMcp = yield* makeBotMcpCompatibility;
  const mcpSettings = settings.getSettings.pipe(Effect.orElseSucceed(() => undefined));
  const readMcpSettings = settings.getSettings.pipe(
    Effect.tapError((cause) => Effect.logWarning("Could not read Bot MCP settings", { cause })),
    Effect.mapError(() => new Y3BotsError({ code: "internal" })),
  );
  const sameMcpSettings = (
    before: ServerSettingsValue | undefined,
    after: ServerSettingsValue | undefined,
    projectIds: readonly ProjectId[],
  ) =>
    before === after ||
    (before?.mcpGatewayEnabled === after?.mcpGatewayEnabled &&
      NodeUtil.isDeepStrictEqual(before?.mcpServers, after?.mcpServers) &&
      projectIds.every((id) =>
        NodeUtil.isDeepStrictEqual(
          before?.projectSettingsOverrides[id]?.mcpServers,
          after?.projectSettingsOverrides[id]?.mcpServers,
        ),
      ));
  const authorityEpoch = (threadId: ThreadId) =>
    store.authority(threadId).pipe(Effect.map(({ epoch }) => epoch));
  const ownsThread = Effect.fn("BotExecutionBridge.ownsThread")(function* (threadId: ThreadId) {
    return (
      (yield* store.ownsThread(threadId)) ||
      (yield* store.findChatByThread(threadId))?.kind === "assigned"
    );
  });
  const authorization = yield* Semaphore.make(1);
  const withAuthorizationCommit = authorization.withPermits(1);
  const activeToolCalls = new Map<ThreadId, number>();
  // Pin the caller through side effects without holding the authorization semaphore across dispatch.
  const withToolAuthority: ExecutionBridge["withToolAuthority"] = (
    threadId,
    epoch,
    effect,
    credentialIsCurrent,
  ) =>
    Effect.acquireUseRelease(
      withAuthorizationCommit(
        Effect.gen(function* () {
          yield* assertAuthorityEpoch(authorityEpoch, threadId, epoch);
          if (credentialIsCurrent !== undefined && !(yield* credentialIsCurrent))
            return yield* new Y3BotsError({ code: "forbidden" });
          const owner = (yield* workers.findByThread(threadId))?.originThreadId ?? threadId;
          activeToolCalls.set(owner, (activeToolCalls.get(owner) ?? 0) + 1);
          return owner;
        }),
      ),
      () => effect,
      (owner) =>
        Effect.sync(() => {
          const count = activeToolCalls.get(owner) ?? 1;
          if (count === 1) activeToolCalls.delete(owner);
          else activeToolCalls.set(owner, count - 1);
        }),
    );
  yield* (
    settings.registerWriteGuard?.((effect) =>
      Effect.uninterruptibleMask((restore) =>
        withAuthorizationCommit(
          Effect.gen(function* () {
            const result = yield* restore(effect);
            const enabled = yield* settings.getSettings.pipe(
              Effect.map(({ mcpGatewayEnabled }) => mcpGatewayEnabled),
              Effect.orElseSucceed(() => false),
            );
            const cleanup =
              enabled || Option.isNone(gateway)
                ? Effect.void
                : yield* gateway.value.fenceBotRoutes();
            return { result, cleanup };
          }),
        ).pipe(
          Effect.flatMap(({ result, cleanup }) =>
            cleanup.pipe(
              Effect.mapError(
                (cause) =>
                  new ServerSettingsError({ settingsPath, operation: "write-file", cause }),
              ),
              Effect.as(result),
            ),
          ),
        ),
      ),
    ) ?? Effect.void
  );
  const authChanges = yield* PubSub.sliding<ProviderInstanceId>(64);
  const mcpRuntimeChanges = yield* PubSub.sliding<ThreadId>(64);
  const mcpRuntimeByThread = new Map<ThreadId, ReadonlyArray<BotMcpRuntimeServerStatus>>();
  const lastAuth = new Map<ProviderInstanceId, BotProviderAuthState>();
  const observedCapabilities = new Map<ProviderInstanceId, BotProviderCapabilities>();
  const beforeThreadMutation = Effect.fn("BotExecutionBridge.beforeThreadMutation")(function* (
    threadId: ThreadId,
    drainingCommand?: BotCommand["type"],
  ) {
    const tombstone = yield* store.deletedThreadOwner(threadId);
    const drainsExecution =
      drainingCommand === "thread.stop" ||
      drainingCommand === "run.interrupt" ||
      drainingCommand === "queued-run.cancel" ||
      drainingCommand === "thread.background-work.settle" ||
      drainingCommand === "subagent.stop" ||
      drainingCommand === "provider-session.detach" ||
      drainingCommand === "delegated_task.completion-delivery.dispose";
    if (tombstone !== undefined && (tombstone.draining === 0 || !drainsExecution))
      return yield* new Y3BotsError({
        code: "deleted",
        ...(tombstone.botId === null ? {} : { botId: tombstone.botId }),
        detail: "This thread is read-only because its Bot was permanently deleted.",
      });
  });
  const isHomeChat = (threadId: ThreadId) =>
    store.findChatByThread(threadId).pipe(Effect.map((chat) => chat?.kind === "home"));
  const beforeCommand = Effect.fn("BotExecutionBridge.beforeCommand")(function* (
    command: BotCommand,
    cascadeIds: readonly ThreadId[] = [],
  ) {
    const protectedIds = protectedThreads(command);
    for (const threadId of new Set([...mutationThreads(command), ...cascadeIds])) {
      yield* beforeThreadMutation(threadId, command.type);
      if (
        command.type === "thread.metadata.update" &&
        command.worktreePath !== undefined &&
        (yield* ownsThread(threadId))
      ) {
        const worker =
          command[PreparedBotWorkspace] === true
            ? yield* workers.findByThread(threadId)
            : undefined;
        if (worker === undefined || worker.authorityRevoked)
          return yield* workspaceDenied("Bot-managed threads cannot change workspace.");
        yield* checkChat(worker.originThreadId);
      }
      if (
        command.type === "thread.delete" &&
        ((yield* store.findChatByThread(threadId)) !== undefined ||
          (yield* workers.findByThread(threadId)) !== undefined)
      )
        return yield* new Y3BotsError({
          code: "forbidden",
          detail: "Use Y3 Bots to delete Bot threads.",
        });
      const changesTitle =
        command.type === "thread.metadata.update" &&
        (command.title !== undefined || command.regenerateTitle === true);
      if (!changesTitle && !protectedIds.includes(threadId)) continue;
      const chat = yield* store.findChatByThread(threadId);
      if (changesTitle && chat?.kind === "home")
        return yield* new Y3BotsError({
          code: "forbidden",
          botId: chat.botId,
          detail: "The Bot Home chat title cannot be changed.",
        });
      if (chat?.kind === "assigned" && (yield* store.isDeletingOrDeleted(chat.botId)))
        return yield* new Y3BotsError({ code: "deleted", botId: chat.botId });
    }
  });
  const projectionError = (cause: ProjectionStore.ProjectionStoreV2Error) =>
    Effect.logWarning("Could not read Bot thread state", { cause }).pipe(
      Effect.andThen(Effect.fail(new Y3BotsError({ code: "internal" }))),
    );
  const projectReadFailure = (cause: ProjectStore.ProjectStoreV2Error) =>
    Effect.logWarning("Could not read Bot project scope", { cause }).pipe(
      Effect.andThen(Effect.fail(new Y3BotsError({ code: "internal" }))),
    );
  const liveProject = Effect.fn("BotExecutionBridge.liveProject")(function* (id: ProjectId) {
    const result = yield* projects.get(id).pipe(Effect.catch(projectReadFailure));
    if (Option.isNone(result) || result.value.archivedAt !== null)
      return yield* workspaceDenied("Bot project is unavailable.");
    return result.value;
  });
  const assertChatScope = Effect.fn("BotExecutionBridge.assertChatScope")(function* (
    bot: BotRecord,
    chat: BotChat,
  ) {
    const shell = yield* projection
      .getThreadShell(chat.threadId)
      .pipe(Effect.catch(projectionError));
    if (
      chat.projectId === undefined ||
      shell === null ||
      shell.projectId !== chat.projectId ||
      shell.deletedAt !== null ||
      shell.archivedAt !== null
    )
      return yield* workspaceDenied("Bot thread workspace no longer matches its scope.");
    const project = yield* liveProject(chat.projectId);
    const checkout = shell.worktreePath ?? project.workspaceRoot;
    if (chat.kind === "assigned" && chat.workspaceLabel !== checkout)
      return yield* workspaceDenied("Bot thread workspace changed after assignment.");
    if (bot.backingProjectId === chat.projectId) return;
    if (yield* isPrivate(checkout))
      return yield* workspaceDenied("An external Bot project cannot use a private Bot directory.");
    if (
      isBotBackingProjectId(chat.projectId) ||
      !(yield* store.isProjectAuthorized(bot.id, chat.projectId))
    )
      return yield* new Y3BotsError({
        code: "forbidden",
        botId: bot.id,
        authorizationReason: "project_not_authorized",
      });
  });
  const homeWakeupSource = Effect.fn("BotExecutionBridge.homeWakeupSource")(function* (
    bot: BotRecord,
    chatId: BotChatId,
    authority?: BotJobStore.HomeWakeupSourceAuthority,
  ) {
    const chat = yield* store.findChat(bot.id, chatId);
    if (
      chat?.kind !== "job" ||
      chat.status !== "active" ||
      chat.jobControl === "cancelled" ||
      (yield* store.deletedThreadOwner(chat.threadId)) !== undefined ||
      !(yield* assertChatScope(bot, chat).pipe(
        Effect.as(true),
        Effect.orElseSucceed(() => false),
      ))
    )
      return undefined;
    if (authority !== undefined) {
      if ((chat.jobControlGeneration ?? 0) !== authority.generation) return undefined;
      const revision =
        chat.projectId === undefined || chat.projectId === bot.backingProjectId
          ? null
          : yield* store.activeProjectAuthorizationRevision(bot.id, chat.projectId);
      if (revision !== authority.projectAuthorizedAt) return undefined;
    }
    return chat;
  });
  const validateHomeWakeup = Effect.fn("BotExecutionBridge.validateHomeWakeup")(function* (
    bot: BotRecord,
    chatId: BotChatId,
    messageId: MessageId,
  ) {
    const sources = yield* jobs.wakeupSourcesForMessage(chatId, messageId);
    if (sources.length === 0) return false;
    for (const source of sources) {
      if (source.valid !== 1 || (yield* homeWakeupSource(bot, source.chatId, source)) === undefined)
        return false;
    }
    return true;
  });
  const checkChat = Effect.fn("BotExecutionBridge.checkChat")(function* (
    threadId: ThreadId,
    syncingHomeModel = false,
  ) {
    yield* beforeThreadMutation(threadId);
    const chat = yield* store.findChatByThread(threadId);
    if (!chat) return yield* new Y3BotsError({ code: "not_found" });
    const bot = yield* store.find(chat.botId);
    if (
      !bot ||
      chat.status !== "active" ||
      jobExecutionClosed(chat) ||
      (bot.status !== "active" && !syncingHomeModel)
    ) {
      return yield* new Y3BotsError({ code: "invalid_transition", botId: chat.botId });
    }
    yield* assertChatScope(bot, chat);
    return { bot, chat };
  });
  const checkOwnedThread = Effect.fn("BotExecutionBridge.checkOwnedThread")(function* (
    threadId: ThreadId,
    allowTerminal = false,
    allowStaleWorker = false,
  ) {
    const worker = yield* workers.findByThread(threadId);
    if (worker !== undefined) yield* beforeThreadMutation(threadId);
    if (worker === undefined) return { ...(yield* checkChat(threadId)), worker };
    if (!workerIsActive(worker) && (!allowTerminal || worker.taskId === null))
      return yield* new Y3BotsError({
        code: "forbidden",
        detail: "This Bot worker is no longer authorized.",
      });
    const owned = yield* checkChat(worker.originThreadId);
    if (
      worker.authorityRevoked ||
      worker.botId !== owned.bot.id ||
      worker.chatId !== owned.chat.id ||
      (!allowStaleWorker && worker.authVersion !== owned.bot.authVersion)
    )
      return yield* new Y3BotsError({ code: "forbidden", botId: owned.bot.id });
    const shell = yield* projection.getThreadShell(threadId).pipe(Effect.catch(projectionError));
    if (shell !== null) {
      const parent = yield* projection
        .getThreadShell(worker.originThreadId)
        .pipe(Effect.catch(projectionError));
      if (
        parent === null ||
        shell.projectId !== parent.projectId ||
        shell.deletedAt !== null ||
        shell.archivedAt !== null
      )
        return yield* workspaceDenied("Bot worker workspace no longer matches its parent project.");
      if (shell.worktreePath !== parent.worktreePath) {
        if (shell.worktreePath === null)
          return yield* workspaceDenied("Bot worker cannot fall back to the project checkout.");
        // A worker may use its own checkout only when workspace preparation recorded it.
        const [checkout] = yield* sql<{
          identity: string | null;
        }>`SELECT directory_identity AS identity
          FROM y3_bot_owned_worktrees WHERE worktree_path = ${shell.worktreePath}
            AND thread_id = ${threadId} AND chat_id = ${owned.chat.id}
            AND bot_id = ${owned.bot.id} AND project_id = ${parent.projectId}`.pipe(
          Effect.tapError((cause) =>
            Effect.logWarning("Could not read Bot worker checkout", { cause }),
          ),
          Effect.mapError(() => new Y3BotsError({ code: "internal" })),
        );
        if (
          checkout === undefined ||
          checkout.identity === null ||
          checkout.identity !== (yield* checkoutIdentity(shell.worktreePath))
        )
          return yield* workspaceDenied(
            "Bot worker checkout does not belong to its parent thread.",
          );
      }
    }
    return { ...owned, worker };
  });
  const assertWorkspaceActionAllowed = Effect.fn("BotExecutionBridge.assertWorkspaceActionAllowed")(
    function* (input: WorkspaceAction) {
      const { threadId, projectId, cwd, targetPath, action } = input;
      const requestedPrivate =
        (cwd != null && (yield* isPrivate(cwd))) ||
        (targetPath != null && (yield* isPrivate(targetPath)));
      const shell =
        threadId === undefined
          ? null
          : yield* projection.getThreadShell(threadId).pipe(Effect.catch(projectionError));
      const backing = [projectId, shell?.projectId].some(
        (id) => id !== undefined && isBotBackingProjectId(id),
      );
      if (action !== "editor" && (requestedPrivate || backing))
        return yield* workspaceDenied("This action is not available in a Bot's private workspace.");
      if (action === "editor" && (requestedPrivate || backing)) {
        if (cwd == null || (threadId !== undefined && (shell === null || shell.deletedAt !== null)))
          return yield* workspaceDenied("Bot workspace could not be verified.");
        if (threadId !== undefined) yield* checkOwnedThread(threadId, true);
        const roots = yield* projects.list().pipe(Effect.catch(projectReadFailure));
        for (const project of roots) {
          if (
            project.archivedAt === null &&
            isBotBackingProjectId(project.projectId) &&
            (projectId === undefined || project.projectId === projectId) &&
            (shell === null || shell.projectId === project.projectId) &&
            inside(yield* canonical(project.workspaceRoot), yield* canonical(cwd)) &&
            (targetPath == null ||
              inside(yield* canonical(project.workspaceRoot), yield* canonical(targetPath)))
          )
            return;
        }
        return yield* workspaceDenied("Bot workspace could not be verified.");
      }
      const owned =
        threadId !== undefined &&
        (isBotThread(threadId) ||
          (yield* ownsThread(threadId)) ||
          (yield* store.deletedThreadOwner(threadId)) !== undefined);
      if (owned && threadId !== undefined) {
        if (action === "move")
          return yield* workspaceDenied("Bot-managed threads cannot change workspace.");
        yield* checkOwnedThread(threadId, true);
        if (shell === null || (projectId !== undefined && shell.projectId !== projectId))
          return yield* workspaceDenied("Bot thread workspace could not be verified.");
        const project = yield* liveProject(shell.projectId);
        const checkout = shell.worktreePath ?? project.workspaceRoot;
        if (
          (cwd != null && !(yield* samePath(cwd, checkout))) ||
          (action === "terminal" && targetPath != null && !(yield* samePath(targetPath, checkout)))
        )
          return yield* workspaceDenied(
            "Requested workspace does not match the Bot thread's checkout.",
          );
      }
      const requested = [...new Set([cwd, targetPath])].filter((value) => value != null);
      if (requested.length === 0) return;
      const paths = yield* Effect.forEach(requested, canonical);
      const protectedRoots = yield* sql<{ path: string; threadId: ThreadId | null }>`
        SELECT workspace_root AS path, NULL AS threadId FROM projection_projects
          WHERE project_id LIKE ${`${BOT_BACKING_PROJECT_PREFIX}%`}
        UNION SELECT worktree_path, thread_id FROM y3_bot_owned_worktrees
        UNION SELECT json_extract(t.payload_json, '$.worktreePath'), t.thread_id
          FROM orchestration_v2_projection_threads t
          WHERE json_extract(t.payload_json, '$.worktreePath') IS NOT NULL AND (
            EXISTS (SELECT 1 FROM y3_bot_owned_threads o WHERE o.thread_id = t.thread_id)
            OR EXISTS (SELECT 1 FROM y3_bot_chats c WHERE c.thread_id = t.thread_id
              AND c.kind = 'assigned' AND c.detached_at IS NULL))`.pipe(
        Effect.mapError(() => workspaceDenied("Bot workspace could not be verified.")),
      );
      for (const root of protectedRoots) {
        const resolved = yield* canonical(root.path);
        if (
          !paths.some(
            (candidate, index) =>
              inside(resolved, candidate) || inside(root.path, requested[index]!),
          )
        )
          continue;
        if (root.threadId === null || (action === "task-folder" && root.threadId !== threadId))
          return yield* workspaceDenied(
            "This action is not available in a Bot's private workspace.",
          );
        yield* checkOwnedThread(root.threadId, true).pipe(
          Effect.mapError(() => workspaceDenied("Bot thread workspace could not be verified.")),
        );
      }
    },
  );
  const ownedPermissions = Effect.fn("BotExecutionBridge.ownedPermissions")(function* (
    threadId: ThreadId,
    bot: BotRecord,
    chat: BotStore.StoredBotChat,
    worker: StoredBotWorker | undefined,
    runtimeMode: RuntimeMode,
    snapshot: Parameters<PermissionResolver>[0]["snapshot"],
    wakeupCycle?: number,
    nativeRun?: OrchestrationV2Run,
  ) {
    const home = worker === undefined && chat.kind === "home";
    const interactiveHome = home && snapshot === undefined;
    const epoch = yield* store.permissionEpoch(threadId);
    const shell = yield* projection.getThreadShell(threadId).pipe(Effect.catch(projectionError));
    const interactionMode = shell?.interactionMode ?? "default";
    const plan = interactionMode === "plan";
    const recap =
      wakeupCycle !== undefined && wakeupCycle > BotJobStore.HOME_COORDINATION_CYCLE_LIMIT;
    if (home && bot.hostAccessRevoking === true)
      return yield* new Y3BotsError({
        code: "unavailable",
        reason: "host_access_teardown_unconfirmed",
        botId: bot.id,
      });
    const grant =
      worker === undefined && chat.kind === "job" ? yield* hostGrants.active(chat.id) : undefined;
    const jobHost =
      grant?.state === "granted" &&
      grant.server_boot_id === jobHostBootId &&
      grant.expected_job_generation === (chat.jobControlGeneration ?? 0) &&
      grant.scope_epoch === epoch &&
      nativeRun !== undefined &&
      nativeRun.completedAt === null &&
      grant.target_run_id === nativeRun.id &&
      nativeRun.userMessageId === BotJobHostGrants.jobHostMessageId(grant.request_id) &&
      bot.status === "active" &&
      chat.status === "active" &&
      !jobExecutionClosed(chat) &&
      !plan &&
      grant.expires_at > DateTime.formatIso(yield* DateTime.now);
    if (grant !== undefined && grant.state !== "requested" && !jobHost)
      return yield* new Y3BotsError({
        code: "conflict",
        botId: bot.id,
        detail: "Job Host Access is reserved for one confirmed run.",
      });
    const base = yield* permissions({
      bot,
      projectId: chat.projectId,
      ceiling: plan || recap ? "read-only" : chat.permissionCeiling,
      runtimeMode: jobHost ? "full-access" : runtimeMode,
      threadOverrides:
        chat.kind === "assigned"
          ? (yield* projection.getThread(chat.threadId).pipe(Effect.catch(projectionError)))
              .toolOverrides
          : undefined,
      ...(snapshot === undefined ? {} : { snapshot }),
    });
    const host =
      jobHost ||
      (interactiveHome && wakeupCycle === undefined && !plan && bot.accessScope === "host");
    if (host && base.ceiling !== "full-access")
      return yield* new Y3BotsError({
        code: "forbidden",
        reason: "full_access_required",
        botId: bot.id,
      });
    const scope = {
      effectiveAccessScope: host
        ? "host"
        : (plan || recap) && interactiveHome
          ? "plan_workspace_readonly"
          : "workspace",
      accessScopeEpoch: jobHost ? epoch : home ? bot.accessScopeEpoch : 0,
      ...(jobHost ? { jobHostRunId: nativeRun.id, jobHostExpiresAt: grant.expires_at } : {}),
      interactionMode,
    } as const;
    const parent = { ...base, ...scope };
    if (worker === undefined) {
      const tools =
        chat.kind === "job"
          ? [
              jobProgressToolName,
              ...(!plan && !jobHost && !base.readOnly ? [jobHostRequestToolName] : []),
            ]
          : interactiveHome
            ? [...coordinatorToolNames].filter(
                (name) =>
                  name !== jobHostRequestToolName ||
                  (!plan && wakeupCycle === undefined && !base.readOnly),
              )
            : [];
      if (tools.length === 0) return parent;
      return {
        ...parent,
        tools: {
          ...parent.tools,
          mcpServers: [...parent.tools.mcpServers, ...tools.map((name) => `t3-code/${name}`)],
        },
      };
    }
    const tools = intersectBotToolAllowlist(parent.tools, worker.toolAllowlist);
    const child = yield* permissions({
      bot: {
        ...bot,
        enabledSkills: tools.skills,
        enabledMcpServers: parent.requestedMcpServers.filter((name) =>
          worker.toolAllowlist.mcpServers.includes(name),
        ),
      },
      projectId: shell?.projectId,
      ceiling: narrowerCeiling(parent.ceiling, worker.permissionCeiling),
      runtimeMode,
      ...(snapshot === undefined ? {} : { snapshot }),
    });
    return { ...child, ...scope };
  });
  const probeBotCapabilities = Effect.fnUntraced(function* (provider: ServerProvider) {
    const probe = yield* adapters.botCapabilityProbe?.(provider.instanceId) ?? Effect.undefined;
    if (probe !== undefined) return yield* readBotCapabilities(probe, provider);
    const adapter = yield* adapters
      .get(provider.instanceId)
      .pipe(Effect.orElseSucceed(() => undefined));
    return yield* readBotCapabilities(adapter, provider);
  });
  const supportsHostAccess = Effect.fn("BotExecutionBridge.supportsHostAccess")(function* (
    instanceId: ProviderInstanceId,
  ) {
    const provider = (yield* providers.getProviders).find(
      (entry) => entry.instanceId === instanceId,
    );
    return (
      provider?.driver === "codey" &&
      provider.enabled &&
      provider.installed &&
      provider.status !== "error" &&
      supportsCodeyBotHostAccess(yield* probeBotCapabilities(provider))
    );
  });
  const negotiateCapability = Effect.fn("BotExecutionBridge.negotiateCapability")(function* ({
    model,
    ceiling,
    requestedCeiling,
    hostAccess,
    passive,
    mcpServers,
  }: Parameters<ExecutionBridge["capability"]>[0]) {
    const provider = (yield* providers.getProviders).find(
      ({ instanceId }) => instanceId === model.instanceId,
    );
    const externalMcpRequested = mcpServers.some(isExternalBotMcp);
    const capabilities =
      provider?.enabled && provider.installed
        ? passive
          ? (provider.botCapabilities ?? observedCapabilities.get(model.instanceId))
          : yield* probeBotCapabilities(provider)
        : undefined;
    if (!passive && capabilities !== undefined)
      observedCapabilities.set(model.instanceId, capabilities);
    const authState = capabilities?.authState;
    if (!passive && authState !== undefined && lastAuth.get(model.instanceId) !== authState) {
      lastAuth.set(model.instanceId, authState);
      yield* PubSub.publish(authChanges, model.instanceId);
    }
    const reason = evaluateBotProviderCapability({
      provider,
      model: model.model,
      capabilities,
      ceiling,
      requestedCeiling,
      externalMcpRequested,
      ...(hostAccess === undefined ? {} : { hostAccess }),
      gatewayAvailable:
        (externalMcpRequested || (provider?.driver === "codey" && ceiling !== "read-only")) &&
        Option.isSome(gateway) &&
        (yield* readMcpSettings).mcpGatewayEnabled,
    });
    const protocol =
      reason === "supported" && provider?.driver === "codey"
        ? hostAccess
          ? 4
          : selectCodeyBotProtocol(capabilities, ceiling)
        : undefined;
    return { reason, protocol };
  });
  const capability = (input: Parameters<ExecutionBridge["capability"]>[0]) =>
    negotiateCapability(input).pipe(
      Effect.map(({ reason }) => reason),
      Effect.orElseSucceed(() => "bot_mcp_gateway_unavailable" as const),
    );
  const resolveMcpCompatibility = Effect.fn("BotExecutionBridge.resolveMcpCompatibility")(
    function* (input: McpCompatibilityInput) {
      const current = yield* readMcpSettings;
      const provider =
        input.model === undefined
          ? undefined
          : (yield* providers.getProviders).find(
              ({ instanceId }) => instanceId === input.model?.instanceId,
            );
      const probe =
        provider?.enabled && provider.installed
          ? yield* adapters.botCapabilityProbe?.(provider.instanceId) ?? Effect.undefined
          : undefined;
      const capabilities = input.passive
        ? ((yield* probe?.observed ?? Effect.undefined) ?? provider?.botCapabilities)
        : provider?.enabled && provider.installed
          ? yield* probeBotCapabilities(provider)
          : undefined;
      const model = input.model?.model || provider?.models[0]?.slug || "";
      const providerSupported =
        input.model === undefined ||
        evaluateBotProviderCapability({
          provider,
          model,
          capabilities,
          ceiling: input.ceiling,
          ...(input.hostAccess === undefined ? {} : { hostAccess: input.hostAccess }),
          gatewayAvailable: true,
        }) === "supported";
      const resolved = yield* resolveMcp({
        ...input,
        settings: current,
        providerSupported,
        gatewayAvailable,
        codey: provider?.driver === "codey",
      });
      const isCurrent = Effect.gen(function* () {
        if (!sameMcpSettings(current, yield* readMcpSettings, input.projectIds)) return false;
        if (provider?.enabled && provider.installed) {
          const live = yield* (
            adapters.botCapabilityProbe?.(provider.instanceId) ?? Effect.undefined
          );
          if (live !== probe) return false;
        }
        return yield* resolved.projectRootsCurrent;
      });
      return { ...resolved, isCurrent };
    },
  );
  const requireCapability = Effect.fn("BotExecutionBridge.requireCapability")(function* ({
    botId,
    ...input
  }: Parameters<ExecutionBridge["requireCapability"]>[0]) {
    const { reason, protocol } = yield* negotiateCapability(input);
    if (reason !== "supported")
      return yield* new Y3BotsError({
        code: "unavailable",
        reason,
        ...(reason === "provider_unauthenticated"
          ? { detail: "Sign in to this provider in its settings to use the Bot." }
          : reason === "provider_network_error"
            ? { detail: "The provider could not be reached. Check the connection and try again." }
            : {}),
        ...(botId === undefined ? {} : { botId }),
      });
    return protocol;
  });
  const lookupNativeRun = (threadId: ThreadId, runId: RunId) =>
    projection.getRun(threadId, runId).pipe(Effect.catch(projectionError));
  const attributedRun = (threadId: ThreadId, run: OrchestrationV2Run, workerId?: BotWorkerId) =>
    resolveNativeBotRun({
      run,
      lookup: (runId) =>
        lookupNativeRun(threadId, runId).pipe(Effect.map((row) => row ?? undefined)),
      message: ({ id }) =>
        projection.getRunMessage(threadId, id).pipe(Effect.catch(projectionError)),
      root: (id, nativeRunId) =>
        runs
          .findByMessage(id, workerId)
          .pipe(
            Effect.map((run) =>
              workerId === undefined || run?.nativeRunId === nativeRunId ? run : undefined,
            ),
          ),
    });
  const beforeTurn = Effect.fn("BotExecutionBridge.beforeTurn")(function* ({
    threadId,
    messageId,
    modelSelection,
    runtimeMode,
    completionParentRunId,
    continuing,
    run: nativeRun,
    message,
    freshOwnerDispatch,
    gatewayAdmission,
  }: Parameters<ExecutionBridge["beforeTurn"]>[0] & {
    readonly freshOwnerDispatch?: true;
    readonly gatewayAdmission?: true;
  }) {
    const ownerMessage = isOwnerWorkerMessage(message);
    const { bot, chat, worker } = yield* checkOwnedThread(
      threadId,
      ownerMessage || nativeRun !== undefined,
      true,
    );
    const followup =
      worker === undefined
        ? undefined
        : nativeRun !== undefined
          ? yield* attributedRun(threadId, nativeRun, worker.id)
          : ownerMessage && !freshOwnerDispatch
            ? yield* runs.findByMessage(messageId, worker.id)
            : undefined;
    const takeover = worker !== undefined && (ownerMessage || followup !== undefined);
    // The original delegation never acquires a new auth version. Only a new owner
    // message, or the exact follow-up it committed, can use the current version.
    if (
      worker !== undefined &&
      worker.authVersion !== bot.authVersion &&
      !(freshOwnerDispatch && ownerMessage) &&
      followup?.configSnapshot.authVersion !== bot.authVersion
    )
      return yield* new Y3BotsError({ code: "forbidden", botId: bot.id });
    if (worker !== undefined && !workerIsActive(worker) && !takeover)
      return yield* new Y3BotsError({ code: "forbidden", botId: bot.id });
    if (
      (ownerMessage || followup !== undefined) &&
      (nativeRun !== undefined ||
        message?.creationSource === "web" ||
        message?.creationSource === "mobile")
    ) {
      const root = (id: MessageId) => store.nativeMessageVersion(threadId, id, chat.id);
      const version =
        nativeRun === undefined
          ? yield* root(messageId)
          : yield* resolveNativeBotRun({
              run: nativeRun,
              root,
              lookup: (id) => lookupNativeRun(threadId, id),
              message: ({ id }) =>
                projection.getRunMessage(threadId, id).pipe(Effect.catch(projectionError)),
            });
      if (version !== bot.authVersion)
        return yield* new Y3BotsError({
          code: "forbidden",
          botId: bot.id,
          detail: "The queued Bot message is no longer authorized.",
        });
    }
    const completion = completionParentRunId ?? message?.delegatedCompletion?.parentRunId;
    const run = takeover
      ? followup
      : worker?.autonomousRunId != null
        ? yield* runs.findRun(bot.id, worker.autonomousRunId)
        : nativeRun !== undefined
          ? yield* attributedRun(threadId, nativeRun)
          : completion !== undefined
            ? yield* lookupNativeRun(threadId, completion).pipe(
                Effect.flatMap((parent) =>
                  parent == null ? Effect.undefined : attributedRun(threadId, parent),
                ),
              )
            : yield* runs.findByMessage(messageId);
    const snapshot = run?.configSnapshot;
    if (!takeover && worker?.autonomousRunId != null && run === undefined)
      return yield* new Y3BotsError({ code: "forbidden", botId: bot.id });
    if (
      run &&
      (run.botId !== bot.id ||
        run.targetThreadId !== (takeover ? threadId : chat.threadId) ||
        snapshot?.authVersion !== bot.authVersion ||
        (!takeover &&
          ((run.status !== "running" && run.status !== "needs_you") ||
            (!continuing &&
              threadId === chat.threadId &&
              completion !== undefined &&
              run.turnsUsed >= run.configSnapshot.bounds.maxTurns) ||
            (run.startedAt !== null &&
              DateTime.toEpochMillis(yield* DateTime.now) - Date.parse(run.startedAt) >=
                run.configSnapshot.bounds.maxElapsedMs))))
    ) {
      return yield* new Y3BotsError({
        code: "forbidden",
        botId: bot.id,
        detail: "The Bot run is no longer authorized.",
      });
    }
    if (
      worker === undefined
        ? !modelSelectionsEqual(
            modelSelection,
            toModelSelection(snapshot?.modelSelection ?? chat.frozenModelSelection),
          )
        : modelSelection.instanceId !== worker.providerInstanceId ||
          modelSelection.model !== worker.model
    ) {
      return yield* new Y3BotsError({
        code: "forbidden",
        botId: bot.id,
        detail: "Use the frozen Bot model.",
      });
    }
    const wakeup =
      chat.kind === "home" ? yield* jobs.wakeupForMessage(chat.id, messageId) : undefined;
    if (chat.kind === "home" && messageId.startsWith(BotJobStore.HOME_WAKEUP_COMMAND_PREFIX)) {
      if (
        wakeup === undefined ||
        wakeup.status === "dropped" ||
        !(yield* validateHomeWakeup(bot, chat.id, messageId))
      ) {
        yield* jobs.dropWakeupDelivery(chat.id, messageId, DateTime.formatIso(yield* DateTime.now));
        return yield* new Y3BotsError({ code: "forbidden", botId: bot.id });
      }
    }
    const policy = yield* ownedPermissions(
      threadId,
      bot,
      chat,
      worker,
      runtimeMode,
      snapshot,
      wakeup?.cycleIndex,
      nativeRun,
    );
    if (
      messageId.startsWith(BotJobHostGrants.JOB_HOST_MESSAGE_PREFIX) &&
      policy.jobHostRunId === undefined
    )
      return yield* new Y3BotsError({ code: "forbidden", botId: bot.id });
    if (!gatewayAdmission)
      yield* requireCapability({
        model: modelSelection,
        ceiling: policy.ceiling,
        hostAccess: policy.effectiveAccessScope === "host",
        mcpServers: policy.tools.mcpServers,
        botId: bot.id,
      }).pipe(
        Effect.catchIf(
          (error) =>
            error.reason === "bot_mcp_gateway_unavailable" && policy.requestedMcpServers.length > 0,
          (error) =>
            resolveMcpCompatibility({
              model: modelSelection,
              ceiling: policy.ceiling,
              selectedServers: policy.requestedMcpServers,
              projectIds: chat.projectId === undefined ? [] : [chat.projectId],
              allowedServers: policy.tools.mcpServers,
            }).pipe(
              Effect.flatMap(({ issues }) =>
                Effect.fail(issues.length > 0 ? botMcpCompatibilityError(issues) : error),
              ),
            ),
        ),
      );
    return policy;
  });
  const currentThreadMessage = Effect.fn("BotExecutionBridge.currentThreadMessage")(function* (
    threadId: ThreadId,
  ) {
    const shell = yield* projection.getThreadShell(threadId);
    const runId = shell?.activeRunId ?? shell?.latestRunId;
    if (runId == null) return undefined;
    return yield* projection.getRunMessage(threadId, runId);
  }, Effect.catch(projectionError));
  const checkInteractiveDispatch = Effect.fn("BotExecutionBridge.checkInteractiveDispatch")(
    function* (
      command: Extract<BotCommand, { type: "message.dispatch" | "runtime-request.respond" }>,
    ) {
      const { bot, chat, worker } = yield* checkOwnedThread(command.threadId, true, true);
      const thread = yield* projection
        .getThread(command.threadId)
        .pipe(Effect.catch(projectionError));
      const selection =
        worker === undefined ? toModelSelection(chat.frozenModelSelection) : thread.modelSelection;
      if (
        command.modelSelection !== undefined &&
        !modelSelectionsEqual(command.modelSelection, selection)
      ) {
        return yield* new Y3BotsError({
          code: "forbidden",
          botId: bot.id,
          detail: "Use the frozen Bot model.",
        });
      }
      if (
        command.type === "message.dispatch" &&
        (command.dispatchMode.type === "defer_start" ||
          command.dispatchMode.type === "steer_active" ||
          command.dispatchMode.type === "restart_active" ||
          (command.deliveryIntent !== undefined && command.deliveryIntent !== "auto") ||
          command.notification !== undefined ||
          command.guestMessageId !== undefined ||
          command.scheduledTaskId !== undefined ||
          command.senderThreadId !== undefined ||
          command.linkedSender !== undefined ||
          command.delegatedCompletion !== undefined ||
          command.restartContinuationOfRunId !== undefined ||
          command.usageLimitContinuationOfRunId !== undefined ||
          command.steerFollowUpOfRunId !== undefined ||
          "runtimeMode" in command ||
          "interactionMode" in command ||
          "toolOverrides" in command)
      ) {
        return yield* new Y3BotsError({
          code: "forbidden",
          botId: bot.id,
          detail: "Bot messages must start a new turn without changing its runtime or tools.",
        });
      }
      if (command.type === "message.dispatch" && worker !== undefined && !workerIsActive(worker)) {
        const {
          runs: [last],
        } = yield* projection
          .getThreadRecords(command.threadId, ["runs"], {
            runStatuses: [],
            includeLatestExecutedRun: true,
          })
          .pipe(Effect.catch(projectionError));
        if (last?.completedAt == null)
          return yield* new Y3BotsError({ code: "invalid_transition", botId: bot.id });
      }
      const accepts =
        command.type === "runtime-request.respond" && command.decision?.startsWith("accept");
      const request =
        command.type === "runtime-request.respond" && (accepts || worker !== undefined)
          ? yield* projection
              .getRuntimeRequest(command.threadId, command.requestId)
              .pipe(Effect.catch(projectionError))
          : undefined;
      const approvalRunId =
        request === undefined
          ? undefined
          : yield* projection
              .getThreadRecords(command.threadId, ["nodes"], { nodeIds: [request.nodeId] })
              .pipe(
                Effect.catch(projectionError),
                Effect.map(({ nodes }) => nodes[0]?.runId),
              );
      if (accepts && approvalRunId == null)
        return yield* new Y3BotsError({ code: "forbidden", botId: bot.id });
      const approvalRun =
        approvalRunId == null ? undefined : yield* lookupNativeRun(command.threadId, approvalRunId);
      const approvalMessage =
        approvalRunId == null
          ? undefined
          : yield* projection
              .getRunMessage(command.threadId, approvalRunId)
              .pipe(Effect.catch(projectionError));
      const attemptId =
        request?.providerTurnId == null
          ? approvalRun?.activeAttemptId
          : ((yield* projection
              .getThreadRecords(command.threadId, ["providerTurns"], {
                providerTurnIds: [request.providerTurnId],
              })
              .pipe(Effect.catch(projectionError))).providerTurns[0]?.runAttemptId ??
            approvalRun?.activeAttemptId);
      const startedModes =
        attemptId == null
          ? undefined
          : (yield* projection
              .getThreadRecords(command.threadId, ["attempts"], { attemptIds: [attemptId] })
              .pipe(Effect.catch(projectionError))).attempts[0]?.startedModes;
      const runtimeMode = startedModes?.runtimeMode ?? thread.runtimeMode;
      const policy = yield* beforeTurn({
        threadId: command.threadId,
        messageId:
          command.type === "message.dispatch"
            ? command.messageId
            : (approvalMessage?.id ?? MessageId.make(`async-answer:${command.requestId}`)),
        modelSelection: approvalRun?.modelSelection ?? selection,
        runtimeMode,
        message: approvalMessage ?? { createdBy: "user", creationSource: "server" },
        ...(approvalRun === undefined ? {} : { run: approvalRun }),
        ...(command.type === "message.dispatch" ? ({ freshOwnerDispatch: true } as const) : {}),
      });
      if (command.type === "runtime-request.respond") {
        if (accepts && (policy.readOnly || isRuntimeModeAbove(runtimeMode, policy.runtimeMode))) {
          return yield* new Y3BotsError({ code: "forbidden", botId: bot.id });
        }
        return { ...command, modelSelection: selection };
      }
      const { deliveryIntent: _deliveryIntent, ...message } = command;
      // A live steer skips turn admission and could reach a session with stale permissions.
      return {
        ...message,
        [BotMessageAdmission]: {
          chatId: chat.id,
          authVersion: bot.authVersion,
          accessScopeEpoch: policy.accessScopeEpoch,
          revocationGeneration: chat.revocationGeneration,
          ...(worker === undefined ? {} : { workerId: worker.id, policy }),
        },
        modelSelection: selection,
        creationSource:
          command.creationSource === "mobile" ? ("mobile" as const) : ("web" as const),
      };
    },
    store.transaction,
  );
  const checkWorkerCompletionDispatch = Effect.fn(
    "BotExecutionBridge.checkWorkerCompletionDispatch",
  )(function* (command: Extract<BotCommand, { type: "message.dispatch" }>) {
    const { bot, chat } = yield* checkChat(command.threadId);
    const completion = command.delegatedCompletion;
    const forbidden = new Y3BotsError({ code: "forbidden", botId: bot.id });
    if (completion === undefined || command.attachments.length > 0) return yield* forbidden;
    const { thread, runs: parentRuns } = yield* projection
      .getThreadRecords(command.threadId, ["runs"], { runIds: [completion.parentRunId] })
      .pipe(Effect.catch(projectionError));
    if (
      chat.kind === "assigned" &&
      (parentRuns[0]?.ordinal ?? 0) < (thread.authorityProviderBoundary ?? 0)
    )
      return yield* forbidden;
    const cohort = parentRuns[0]?.delegatedCompletion;
    const delivery = cohort?.delivery;
    if (
      cohort?.disposition !== "open" ||
      delivery?.messageId !== command.messageId ||
      delivery.generation !== completion.generation
    )
      return yield* forbidden;
    const modelSelection = toModelSelection(chat.frozenModelSelection);
    yield* beforeTurn({
      threadId: command.threadId,
      messageId: command.messageId,
      modelSelection,
      runtimeMode: thread.runtimeMode,
      completionParentRunId: completion.parentRunId,
    });
    return { ...command, modelSelection };
  });
  const reserveWorker = Effect.fn("BotExecutionBridge.reserveWorker")(function* (
    input: Parameters<ExecutionBridge["reserveWorker"]>[0],
  ) {
    const { bot, chat } = yield* checkChat(input.threadId);
    if (
      chat.kind === "home" ||
      chat.projectId === undefined ||
      isBotBackingProjectId(chat.projectId) ||
      input.projectId !== chat.projectId
    )
      return yield* workspaceDenied("Delegate workers from a Job Chat in the target project.");
    const key = BotClientRequestId.make(input.clientRequestId);
    const existing = yield* workers.findByRequest(bot.id, key);
    if (
      existing &&
      (existing.chatId !== chat.id ||
        existing.commandId !== input.commandId ||
        existing.providerInstanceId !== input.modelSelection.instanceId ||
        existing.model !== input.modelSelection.model ||
        existing.status === "failed" ||
        existing.status === "stopped")
    )
      return yield* new Y3BotsError({
        code: "invalid_transition",
        botId: bot.id,
        detail: "This worker request was already reserved.",
      });
    if (existing && existing.authVersion !== bot.authVersion)
      return yield* new Y3BotsError({ code: "forbidden", botId: bot.id });
    const run = yield* attributedRun(input.threadId, input.parentRun);
    const snapshot = run?.configSnapshot;
    if (
      run &&
      (run.botId !== bot.id ||
        run.targetThreadId !== chat.threadId ||
        snapshot?.authVersion !== bot.authVersion ||
        (run.status !== "running" && run.status !== "needs_you") ||
        (run.startedAt !== null &&
          DateTime.toEpochMillis(yield* DateTime.now) - Date.parse(run.startedAt) >=
            run.configSnapshot.bounds.maxElapsedMs))
    )
      return yield* new Y3BotsError({ code: "forbidden", botId: bot.id });
    const shell = yield* projection
      .getThreadShell(input.threadId)
      .pipe(Effect.catch(projectionError));
    const parent = yield* permissions({
      bot,
      projectId: chat.projectId,
      ceiling: shell?.interactionMode === "plan" ? "read-only" : chat.permissionCeiling,
      runtimeMode: input.parentRuntimeMode,
      threadOverrides:
        chat.kind === "assigned"
          ? (yield* projection.getThread(chat.threadId).pipe(Effect.catch(projectionError)))
              .toolOverrides
          : undefined,
      ...(snapshot === undefined ? {} : { snapshot }),
    });
    const child = yield* permissions({
      bot,
      projectId: input.projectId,
      ceiling: parent.ceiling,
      runtimeMode: input.runtimeMode,
      ...(snapshot === undefined ? {} : { snapshot }),
    });
    if (child.readOnly)
      return yield* new Y3BotsError({
        code: "forbidden",
        botId: bot.id,
        detail: "Read-only Bots cannot delegate worktree writes.",
      });
    const inheritedTools = intersectBotToolAllowlist(parent.tools, child.tools);
    const toolAllowlist = existing
      ? intersectBotToolAllowlist(inheritedTools, existing.toolAllowlist)
      : inheritedTools;
    const ceiling = existing
      ? narrowerCeiling(child.ceiling, existing.permissionCeiling)
      : child.ceiling;
    yield* requireCapability({
      model: input.modelSelection,
      ceiling,
      requestedCeiling: input.runtimeMode,
      mcpServers: toolAllowlist.mcpServers,
      botId: bot.id,
    });
    if (existing) {
      const row = {
        ...existing,
        toolAllowlist,
        permissionCeiling: ceiling,
        updatedAt: DateTime.formatIso(yield* DateTime.now),
      };
      yield* workers.updateAuthority(row);
      return { row, runtimeMode: ceiling === "read-only" ? "approval-required" : ceiling };
    }
    if (
      run !== undefined &&
      (yield* workers.list(bot.id, true)).filter(
        ({ autonomousRunId }) => autonomousRunId === run.id,
      ).length >= run.configSnapshot.bounds.maxConcurrentWorkers
    )
      return yield* new Y3BotsError({
        code: "forbidden",
        botId: bot.id,
        detail: "The Bot run reached its worker limit.",
      });
    const now = DateTime.formatIso(yield* DateTime.now);
    const workerThreadId = ThreadId.make(
      `${BOT_WORKER_THREAD_PREFIX}${derive.delegatedTaskThread({ commandId: input.commandId })}`,
    );
    const row: StoredBotWorker = {
      id: BotWorkerId.make(yield* random.uuidV4()),
      botId: bot.id,
      chatId: chat.id,
      originThreadId: chat.threadId,
      autonomousRunId: run?.id ?? null,
      authorityRevoked: 0,
      authVersion: bot.authVersion,
      commandId: input.commandId,
      taskId: null,
      workerThreadId,
      title: input.title.slice(0, 180),
      providerInstanceId: input.modelSelection.instanceId,
      model: input.modelSelection.model,
      worktreePath: null,
      branch: null,
      prUrl: null,
      permissionCeiling: child.ceiling,
      toolAllowlist,
      status: "queued",
      waitingReason: "queued",
      summary: null,
      reportedBackAt: null,
      createdAt: now,
      updatedAt: now,
    };
    yield* store.reserveThread(workerThreadId);
    yield* workers.insert(row, key);
    return { row, runtimeMode: child.runtimeMode };
  }, store.transaction);
  const workerReportControls = Effect.fn("BotExecutionBridge.workerReportControls")(function* <
    A extends WorkerReportControls,
  >(threadId: ThreadId, controls: A) {
    const messages = yield* projection.getMessagesById(
      threadId,
      controls.runs.map((run) => run.userMessageId),
    );
    const takeover = new Set<RunId>();
    for (const run of controls.runs) {
      const message = messages.get(run.userMessageId);
      if (
        (isOwnerWorkerMessage(message) &&
          (message?.creationSource === "web" || message?.creationSource === "mobile")) ||
        [
          run.restartContinuationOfRunId,
          run.manualContinuationOfRunId,
          run.usageLimitContinuationOfRunId,
          message?.delegatedCompletion?.parentRunId,
        ].some((source) => source !== undefined && takeover.has(source))
      )
        takeover.add(run.id);
    }
    if (takeover.size === 0) return controls;
    const isDelegatedWork = ({ runId }: { readonly runId?: RunId | null | undefined }) =>
      runId == null || !takeover.has(runId);
    return {
      ...controls,
      runs: controls.runs.filter(({ id }) => !takeover.has(id)),
      messages: controls.messages.filter(isDelegatedWork),
      subagents: controls.subagents.filter(isDelegatedWork),
      turnItems: controls.turnItems.filter(isDelegatedWork),
      providerThreads: controls.providerThreads.map((thread) =>
        thread.pendingBackgroundTasks === undefined
          ? thread
          : {
              ...thread,
              pendingBackgroundTasks: thread.pendingBackgroundTasks.filter(isDelegatedWork),
            },
      ),
    };
  });
  const verifiedMcpWorkspace = Effect.fn("BotExecutionBridge.verifiedMcpWorkspace")(function* (
    threadId: ThreadId,
    requestedCwd: string | null,
  ) {
    const { bot, chat, worker } = yield* checkOwnedThread(threadId, true, true);
    const thread = yield* projection.getThreadShell(threadId).pipe(Effect.catch(projectionError));
    if (thread === null || requestedCwd === null)
      return yield* workspaceDenied("Bot MCP workspace is unavailable.");
    const project = yield* liveProject(thread.projectId);
    const selected = thread.worktreePath ?? project.workspaceRoot;
    if (!(yield* samePath(requestedCwd, selected)))
      return yield* workspaceDenied("Bot MCP workspace does not match the authorized checkout.");
    const cwd = yield* fs
      .realPath(selected)
      .pipe(Effect.mapError(() => workspaceDenied("Bot MCP workspace is unavailable.")));
    const directory = yield* checkoutIdentity(cwd);
    if (directory === null) return yield* workspaceDenied("Bot MCP workspace is not a directory.");
    if (thread.projectId === bot.backingProjectId) {
      if (thread.worktreePath !== null || cwd !== (yield* memory.verifiedWorkspace(bot.id)))
        return yield* workspaceDenied("Bot Home checkout could not be verified.");
    } else if (thread.worktreePath !== null && chat.kind !== "assigned" && worker === undefined) {
      const [checkout] = yield* sql<{ identity: string | null }>`
        SELECT directory_identity AS identity FROM y3_bot_owned_worktrees
        WHERE thread_id = ${threadId} AND chat_id = ${chat.id} AND bot_id = ${bot.id}
          AND project_id = ${thread.projectId} AND worktree_path = ${thread.worktreePath}`.pipe(
        Effect.tapError((cause) => Effect.logWarning("Could not read Bot MCP checkout", { cause })),
        Effect.mapError(() => new Y3BotsError({ code: "internal" })),
      );
      if (checkout?.identity !== directory)
        return yield* workspaceDenied("Bot MCP checkout could not be verified.");
    }
    return { bot, chat, worker, thread, cwd, directory };
  });

  const checkHomeExpectations = Effect.fn("BotExecutionBridge.checkHomeExpectations")(function* (
    command: BotCommand,
  ) {
    if (!homeExpectations(command)) return;
    const { expectedAccessScopeEpoch, expectedInteractionMode, threadId } = command;
    const chat = yield* store.findChatByThread(threadId);
    const bot = chat?.kind === "home" ? yield* store.find(chat.botId) : undefined;
    if (bot === undefined || chat?.id !== bot.homeChatId) return yield* invalidHomeExpectations();
    const shell = yield* projection.getThreadShell(threadId).pipe(Effect.catch(projectionError));
    if (
      shell === null ||
      (expectedAccessScopeEpoch !== undefined &&
        expectedAccessScopeEpoch !== bot.accessScopeEpoch) ||
      (expectedInteractionMode !== undefined && expectedInteractionMode !== shell.interactionMode)
    )
      return yield* new Y3BotsError({
        code: "conflict",
        homeAuthorizationChanged: true,
        botId: bot.id,
        detail: "Bot Home permissions or interaction mode changed. Review them and send again.",
      });
  });
  const homeMessageDispatch = yield* Ref.make<HomeMessageDispatchWrapper | undefined>(undefined);
  const runtimeResponseAuthority = Effect.fn("BotExecutionBridge.runtimeResponseAuthority")(
    function* (threadId: ThreadId) {
      const worker = yield* workers.findByThread(threadId);
      const chat = yield* store.findChatByThread(worker?.originThreadId ?? threadId);
      if ((yield* store.deletedThreadOwner(threadId)) !== undefined)
        return yield* new Y3BotsError({ code: "forbidden" });
      if (chat?.kind !== "job") return undefined;
      const bot = yield* store.find(chat.botId);
      if (
        bot?.status !== "active" ||
        chat.status !== "active" ||
        jobExecutionClosed(chat) ||
        (yield* store.permissionTeardownPending(threadId))
      )
        return yield* new Y3BotsError({ code: "forbidden", botId: chat.botId });
      yield* assertChatScope(bot, chat);
      const hostGrant = yield* hostGrants.active(chat.id);
      if (
        hostGrant?.state === "revoking" ||
        (hostGrant?.state === "granted" &&
          hostGrant.expires_at <= DateTime.formatIso(yield* DateTime.now))
      )
        return yield* new Y3BotsError({ code: "forbidden", botId: chat.botId });
      return {
        chatId: chat.id,
        generation: chat.jobControlGeneration ?? 0,
        permissionEpoch: yield* store.permissionEpoch(threadId),
      };
    },
  );
  const assertMessageDeliveryAuthority = Effect.fn(
    "BotExecutionBridge.assertMessageDeliveryAuthority",
  )(function* (threadId: ThreadId, messageId: MessageId) {
    if (messageId.startsWith("async-answer:")) {
      const [bound] = yield* sql<RuntimeResponseAuthority>`SELECT chat_id AS chatId, generation,
        permission_epoch AS permissionEpoch FROM y3_bot_message_response_authority
        WHERE thread_id = ${threadId} AND message_id = ${messageId}`.pipe(
        Effect.tapError((cause) =>
          Effect.logWarning("Could not load Job answer authority", { cause }),
        ),
        Effect.mapError(() => new Y3BotsError({ code: "internal" })),
      );
      const current = yield* runtimeResponseAuthority(threadId);
      if (!NodeUtil.isDeepStrictEqual(bound, current))
        return yield* new Y3BotsError({
          code: "forbidden",
          detail: "Job authority changed before answer delivery.",
        });
    }
    if (messageId.startsWith(BotJobStore.HOME_WAKEUP_COMMAND_PREFIX)) {
      const { bot, chat } = yield* checkChat(threadId);
      if (chat.kind !== "home" || !(yield* validateHomeWakeup(bot, chat.id, messageId))) {
        yield* jobs.dropWakeupDelivery(chat.id, messageId, DateTime.formatIso(yield* DateTime.now));
        return yield* new Y3BotsError({
          code: "forbidden",
          detail: "Job authority changed before Home wakeup delivery.",
        });
      }
    }
  });
  const service: ExecutionBridge = {
    jobHostBootId,
    registerHomeMessageDispatch: (wrap) =>
      Effect.acquireRelease(Ref.set(homeMessageDispatch, wrap), () =>
        Ref.set(homeMessageDispatch, undefined),
      ),
    withHomeMessageDispatch: (command, dispatch) =>
      isBotThread(command.threadId)
        ? Ref.get(homeMessageDispatch).pipe(
            Effect.flatMap((wrap) =>
              wrap === undefined
                ? dispatch
                : wrap(command.threadId, checkHomeExpectations(command), dispatch, true),
            ),
          )
        : dispatch,
    checkHomeMessageIntake: (command) =>
      homeExpectations(command)
        ? Ref.get(homeMessageDispatch).pipe(
            Effect.flatMap((wrap) => {
              const check = checkHomeExpectations(command);
              return wrap === undefined ? check : wrap(command.threadId, check, Effect.void, false);
            }),
          )
        : Effect.void,
    withAuthorizationCommit,
    bindMcpRoute: Effect.fn("BotExecutionBridge.bindMcpRoute")(function* (input) {
      const { threadId, providerSessionId, authVersion, projectAuthorizationRevision } = input;
      const { bot, chat, worker, thread, cwd, directory } = yield* verifiedMcpWorkspace(
        threadId,
        input.cwd,
      );
      const projectId = thread.projectId;
      const authorityEpochAtBind = yield* authorityEpoch(threadId);
      const key = [
        bot.id,
        chat.id,
        projectId,
        threadId,
        providerSessionId,
        authorityEpochAtBind,
        authVersion,
        projectAuthorizationRevision,
        cwd,
        directory,
      ]
        .map((part) => {
          const value = String(part);
          return `${value.length}:${value}`;
        })
        .join("");
      const admit: McpGateway.BotMcpRouteAuthority["admit"] = Effect.fnUntraced(
        function* (target, action) {
          const snapshot = yield* mcpSettings;
          if (!snapshot?.mcpGatewayEnabled || !gatewayAvailable) return undefined;
          const compatibility = yield* resolveMcp({
            settings: snapshot,
            gatewayAvailable,
            providerSupported: true,
            codey: false,
            selectedServers: [target.name],
            projectIds: [projectId],
            checkout: { projectId, cwd },
          }).pipe(Effect.option);
          if (Option.isNone(compatibility)) return undefined;
          const { launchServers, projectRootsCurrent } = compatibility.value;
          if (!NodeUtil.isDeepStrictEqual(launchServers[0]?.transport, target.transport))
            return undefined;
          return yield* withAuthorizationCommit(
            Effect.gen(function* () {
              if ((yield* authorityEpoch(threadId)) !== authorityEpochAtBind) return undefined;
              if (
                !sameMcpSettings(snapshot, yield* mcpSettings, [projectId]) ||
                !(yield* projectRootsCurrent)
              )
                return undefined;
              const live = yield* verifiedMcpWorkspace(threadId, cwd);
              if (
                live.bot.id !== bot.id ||
                live.bot.authVersion !== authVersion ||
                live.chat.id !== chat.id ||
                live.thread.projectId !== projectId ||
                live.cwd !== cwd ||
                live.directory !== directory
              )
                return undefined;
              const tools = yield* service.tools(threadId, live.thread.runtimeMode, true);
              if (
                tools?.authVersion !== authVersion ||
                tools.projectAuthorizationRevision !== projectAuthorizationRevision ||
                !tools.tools.mcpServers.includes(target.name)
              )
                return undefined;
              return action();
            }).pipe(Effect.orElseSucceed(() => undefined)),
          );
        },
      );
      const owner = worker?.originThreadId ?? threadId;
      return {
        botId: bot.id,
        projectId,
        authorityEpoch: authorityEpochAtBind,
        cwd,
        key,
        admit,
        withCall: (target, work) =>
          Effect.acquireUseRelease(
            admit(target, () => {
              activeToolCalls.set(owner, (activeToolCalls.get(owner) ?? 0) + 1);
              return true;
            }),
            (admitted) => (admitted ? work : Effect.undefined),
            (admitted) =>
              Effect.sync(() => {
                if (!admitted) return;
                const count = activeToolCalls.get(owner) ?? 1;
                if (count === 1) activeToolCalls.delete(owner);
                else activeToolCalls.set(owner, count - 1);
              }),
          ),
      };
    }),
    authorizeApprovalSend: Effect.fn("BotExecutionBridge.authorizeApprovalSend")(
      <A, E>(scope: Scope.Scope, check: Effect.Effect<A, E>) =>
        Effect.uninterruptibleMask((restore) =>
          restore(authorization.take(1)).pipe(
            Effect.andThen(Scope.addFinalizer(scope, authorization.release(1))),
            Effect.andThen(restore(check)),
          ),
        ),
    ),
    skillPins: store.skillPins,
    assertWorkspaceActionAllowed,
    assertChatScope,
    homeWakeupSource,
    verifyJobHostRoute: Effect.fn("BotExecutionBridge.verifyJobHostRoute")(function* (chat) {
      if (
        !gatewayAvailable ||
        chat.projectId === undefined ||
        !(yield* mcpSettings)?.mcpGatewayEnabled
      )
        return yield* new Y3BotsError({
          code: "unavailable",
          reason: "bot_mcp_gateway_unavailable",
        });
      const shell = yield* projection
        .getThreadShell(chat.threadId)
        .pipe(Effect.catch(projectionError));
      const project = yield* liveProject(chat.projectId);
      yield* verifiedMcpWorkspace(chat.threadId, shell?.worktreePath ?? project.workspaceRoot);
    }),
    ownsThread,
    allowsAutomaticTitle: (threadId) => isHomeChat(threadId).pipe(Effect.map((home) => !home)),
    isHomeChat,
    authorityEpoch,
    permissionEpoch: store.permissionEpoch,
    runtimeResponseAuthority,
    assertMessageDeliveryAuthority,
    recordMessageResponseAuthority: Effect.fn("BotExecutionBridge.recordMessageResponseAuthority")(
      function* (threadId, messageId, authority) {
        if (!NodeUtil.isDeepStrictEqual(yield* runtimeResponseAuthority(threadId), authority))
          return yield* new Y3BotsError({
            code: "forbidden",
            detail: "Job authority changed while accepting the answer.",
          });
        const { bot, chat } = yield* checkOwnedThread(threadId, true, true);
        yield* store.authorizeNativeMessage(threadId, messageId, chat.id, bot.authVersion);
        yield* sql`INSERT INTO y3_bot_message_response_authority ${sql.insert({
          thread_id: threadId,
          message_id: messageId,
          chat_id: authority.chatId,
          generation: authority.generation,
          permission_epoch: authority.permissionEpoch,
        })}`.pipe(
          Effect.tapError((cause) =>
            Effect.logWarning("Could not persist Job answer authority", { cause }),
          ),
          Effect.mapError(() => new Y3BotsError({ code: "internal" })),
        );
      },
    ),
    markMessageDelivered: (messageId) =>
      messageId.startsWith(BotJobStore.HOME_WAKEUP_COMMAND_PREFIX)
        ? DateTime.now.pipe(
            Effect.flatMap((at) => jobs.markWakeupDelivered(messageId, DateTime.formatIso(at))),
          )
        : Effect.void,
    expireJobHostGrant: Effect.fn("BotExecutionBridge.expireJobHostGrant")(
      function* (threadId, runId) {
        const chat = yield* store.findChatByThread(threadId);
        if (chat?.kind !== "job") return;
        const grant = yield* hostGrants.active(chat.id);
        const at = DateTime.formatIso(yield* DateTime.now);
        if (grant?.state !== "granted" || grant.target_run_id !== runId || grant.expires_at > at)
          return;
        if (!(yield* hostGrants.fence(grant.request_id, "expired", at))) return;
        yield* store.advancePermissionEpoch(threadId, true);
        yield* store.revokeNativeMessages(chat.id);
        return true;
      },
      (fence, threadId) =>
        withAuthorizationCommit(store.transaction(fence)).pipe(
          Effect.flatMap((fenced) =>
            fenced ? BotJobStore.retireJobResponses(outbox, threadId) : Effect.void,
          ),
          Effect.uninterruptible,
        ),
    ),
    codeyProcess: store.codeyProcess,
    recordCodeyProcess: store.recordCodeyProcess,
    forgetCodeyProcess: store.forgetCodeyProcess,
    resolveMcpCompatibility,
    withToolAuthority,
    hasActiveToolCall: (threadId) => activeToolCalls.has(threadId),
    isThreadDeleted: (threadId) =>
      store.deletedThreadOwner(threadId).pipe(Effect.map((owner) => owner?.draining === 0)),
    permissions,
    assertThreadWritable: beforeThreadMutation,
    projectHomeMessage: Effect.fn("BotExecutionBridge.projectHomeMessage")(function* (message) {
      if (!isBotThread(message.threadId)) return undefined;
      if (
        !collectComposerContextReferences(message.text).some(({ kind }) => kind === "thread") &&
        !message.context?.records.some(({ kind }) => kind === "thread")
      )
        return undefined;
      const chat = yield* store.findChatByThread(message.threadId);
      if (chat?.kind !== "home") return undefined;
      const bot = yield* store.find(chat.botId);
      if (bot === undefined || bot.hostEnvironmentId !== (yield* identity.getEnvironmentId))
        return yield* new Y3BotsError({ code: "forbidden" });
      return yield* references.projectPrompt(bot, message.id, message);
    }),
    beforeThreadMutation: Effect.fn("BotExecutionBridge.checkAuthorityCommit")(function* (
      command: BotCommand,
      cascadeIds = [],
    ) {
      yield* beforeCommand(command, cascadeIds);
      yield* checkHomeExpectations(command);
      const delivery = yield* BotThreadReferences.AcceptanceDispatch;
      if (
        command.type === "message.dispatch" &&
        delivery?.commandId === command.commandId &&
        delivery.threadId === command.threadId
      )
        yield* delivery.check;
      if (
        command.type === "runtime-request.respond" &&
        command.decision?.startsWith("accept") &&
        command.createdBy !== undefined &&
        command.createdBy !== "user" &&
        (yield* ownsThread(command.threadId))
      )
        return yield* new Y3BotsError({ code: "forbidden" });
      yield* checkAuthorityCommit(authorityEpoch, command, (threadId) =>
        Effect.gen(function* () {
          if ((yield* store.findChatByThread(threadId))?.kind === "assigned")
            return yield* new Y3BotsError({
              code: "forbidden",
              detail: "Assigned threads require current Bot authority.",
            });
        }),
      );
      if (command.type === "message.dispatch" || command.type === "runtime-request.respond") {
        const worker = yield* workers.findByThread(command.threadId);
        const chat = yield* store.findChatByThread(worker?.originThreadId ?? command.threadId);
        if (chat !== undefined && jobExecutionClosed(chat))
          return yield* new Y3BotsError({ code: "invalid_transition", botId: chat.botId });
        if (
          command.type === "message.dispatch" &&
          command.messageId.startsWith(BotJobStore.HOME_WAKEUP_COMMAND_PREFIX)
        ) {
          const wakeup =
            chat?.kind === "home"
              ? yield* jobs.wakeupForMessage(chat.id, command.messageId)
              : undefined;
          const shell = yield* projection
            .getThreadShell(command.threadId)
            .pipe(Effect.catch(projectionError));
          if (
            !(yield* BotDispatch) ||
            command.createdBy !== "system" ||
            command.creationSource !== "server" ||
            wakeup?.status !== "dispatched" ||
            wakeup.commandId !== command.commandId ||
            !(yield* (yield* BotJobStore.HomeWakeupSources) ?? Effect.succeed(false)) ||
            shell === null ||
            shell.activeRunId !== null ||
            shell.status === "queued" ||
            shell.pendingRuntimeRequest != null
          )
            return yield* new Y3BotsError({ code: "conflict" });
        }
      }
      if (command.type === "message.dispatch") {
        const admitted = command[BotMessageAdmission];
        if (
          admitted !== undefined &&
          admitted.workerId === undefined &&
          command.modelSelection !== undefined
        ) {
          const chat = yield* store.findChatByThread(command.threadId);
          if (
            chat?.id === admitted.chatId &&
            !modelSelectionsEqual(
              command.modelSelection,
              toModelSelection(chat.frozenModelSelection),
            )
          )
            return yield* new Y3BotsError({
              code: "conflict",
              botId: chat.botId,
              detail: "The Bot chat model changed before the message was accepted. Send it again.",
            });
        }
      }
      if (
        command.type === "message.dispatch" ||
        command.type === "queued-run.start" ||
        command.type === "queued-message.promote-to-steer" ||
        command.type === "queue.resume" ||
        command.type === "prepared-run.retry"
      ) {
        const worker = yield* workers.findByThread(command.threadId);
        if (worker?.authorityRevoked)
          return yield* new Y3BotsError({ code: "forbidden", botId: worker.botId });
      }
    }),
    authStateChanges: Stream.fromPubSub(authChanges),
    mcpRuntimeChanges: Stream.fromPubSub(mcpRuntimeChanges),
    mcpRuntimeStatus: (threadId) => Effect.sync(() => mcpRuntimeByThread.get(threadId) ?? []),
    reportMcpRuntimeStatus: Effect.fn("BotExecutionBridge.reportMcpRuntimeStatus")(
      function* (threadId, status) {
        const checkedAt = DateTime.formatIso(yield* DateTime.now);
        const previous = mcpRuntimeByThread.get(threadId) ?? [];
        const last = previous.find(({ serverName }) => serverName === status.serverName);
        if (
          last !== undefined &&
          NodeUtil.isDeepStrictEqual(last, { ...status, checkedAt: last.checkedAt })
        )
          return;
        mcpRuntimeByThread.delete(threadId);
        mcpRuntimeByThread.set(threadId, [
          { ...status, checkedAt },
          ...previous.filter(({ serverName }) => serverName !== status.serverName).slice(0, 15),
        ]);
        if (mcpRuntimeByThread.size > 1024) {
          const oldest = mcpRuntimeByThread.keys().next().value;
          if (oldest !== undefined) mcpRuntimeByThread.delete(oldest);
        }
        yield* PubSub.publish(mcpRuntimeChanges, threadId);
      },
    ),
    clearMcpRuntimeStatus: Effect.fn("BotExecutionBridge.clearMcpRuntimeStatus")(
      function* (threadId, name) {
        const previous = mcpRuntimeByThread.get(threadId);
        if (previous === undefined) return;
        const next = previous.filter(
          ({ serverName, status }) =>
            status !== "unavailable" || (name !== undefined && serverName !== name),
        );
        if (next.length === 0) mcpRuntimeByThread.delete(threadId);
        else mcpRuntimeByThread.set(threadId, next);
        if (previous.length !== next.length) yield* PubSub.publish(mcpRuntimeChanges, threadId);
      },
    ),
    capability,
    requireCapability,
    supportsHostAccess,
    onWorkspacePrepared: Effect.fn("BotExecutionBridge.onWorkspacePrepared")(
      function* (threadId, events) {
        const run = events.find(
          (event) => event.type === "run.updated" && event.threadId === threadId,
        );
        if (run?.type !== "run.updated" || run.payload.workspacePreparation?.type !== "worktree")
          return;
        const worker = yield* workers.findByThread(threadId);
        if (worker === undefined) return;
        const chat = yield* store.findChat(worker.botId, worker.chatId);
        const shell = yield* projection
          .getThreadShell(threadId)
          .pipe(Effect.catch(projectionError));
        if (
          chat?.threadId !== worker.originThreadId ||
          shell?.worktreePath == null ||
          shell.projectId !== chat.projectId
        )
          return;
        yield* store.recordOwnedWorktree({
          botId: worker.botId,
          chatId: worker.chatId,
          threadId,
          projectId: shell.projectId,
          path: shell.worktreePath,
          identity: yield* checkoutIdentity(shell.worktreePath).pipe(
            Effect.orElseSucceed(() => null),
          ),
          createdAt: DateTime.formatIso(run.occurredAt),
        });
      },
    ),
    onMessageAccepted: Effect.fn("BotExecutionBridge.onMessageAccepted")(
      function* (command, events) {
        const delivery = yield* BotThreadReferences.AcceptanceDispatch;
        if (delivery?.commandId === command.commandId && delivery.threadId === command.threadId)
          yield* delivery.record(events);
        if (command.messageId.startsWith(BotJobHostGrants.JOB_HOST_MESSAGE_PREFIX)) {
          const { chat, bot } = yield* checkChat(command.threadId);
          const grant = chat.kind === "job" ? yield* hostGrants.active(chat.id) : undefined;
          if (
            grant?.state !== "granted" ||
            grant.server_boot_id !== jobHostBootId ||
            grant.scope_epoch !== (yield* store.permissionEpoch(chat.threadId)) ||
            grant.expected_job_generation !== (chat.jobControlGeneration ?? 0) ||
            grant.expires_at <= DateTime.formatIso(yield* DateTime.now) ||
            command.messageId !== BotJobHostGrants.jobHostMessageId(grant.request_id) ||
            !events.some(
              (event) =>
                event.type === "run.created" &&
                event.threadId === command.threadId &&
                event.payload.id === grant.target_run_id &&
                event.payload.status === "starting" &&
                event.payload.userMessageId === command.messageId,
            )
          )
            return yield* new Y3BotsError({ code: "conflict", botId: bot.id });
          return;
        }
        const owner = isBotThread(command.threadId)
          ? yield* store.findChatByThread(command.threadId)
          : undefined;
        if (owner?.kind === "job") {
          const grant = yield* hostGrants.active(owner.id);
          if (grant?.state === "granted" || grant?.state === "revoking")
            return yield* new Y3BotsError({ code: "conflict", botId: owner.botId });
        }
        if (command.messageId.startsWith(BotJobStore.HOME_WAKEUP_COMMAND_PREFIX)) {
          if (
            !events.some(
              (event) =>
                event.type === "run.created" &&
                event.threadId === command.threadId &&
                event.payload.status === "starting",
            )
          )
            return yield* new Y3BotsError({ code: "conflict" });
          const home = yield* store.findChatByThread(command.threadId);
          const bot = home?.kind === "home" ? yield* store.find(home.botId) : undefined;
          if (
            home === undefined ||
            bot === undefined ||
            !(yield* (yield* BotJobStore.HomeWakeupSources) ?? Effect.succeed(false)) ||
            !(yield* validateHomeWakeup(bot, home.id, command.messageId))
          )
            return yield* new Y3BotsError({ code: "conflict" });
          yield* jobs.finishWakeup(
            command.commandId,
            DateTime.formatIso(yield* DateTime.now),
            "completed",
            true,
          );
          return;
        }
        const admitted = command[BotMessageAdmission];
        if (admitted === undefined || !isOwnerWorkerMessage(command)) return;
        const { bot, chat, worker } = yield* checkOwnedThread(command.threadId, true, true);
        if (
          admitted.chatId !== chat.id ||
          admitted.authVersion !== bot.authVersion ||
          admitted.accessScopeEpoch !==
            (worker === undefined && chat.kind === "home" ? bot.accessScopeEpoch : 0) ||
          admitted.revocationGeneration !== chat.revocationGeneration ||
          admitted.workerId !== worker?.id
        )
          return yield* new Y3BotsError({ code: "forbidden", botId: bot.id });
        yield* store.authorizeNativeMessage(
          command.threadId,
          command.messageId,
          chat.id,
          admitted.authVersion,
        );
        if (
          (yield* store.nativeMessageVersion(command.threadId, command.messageId, chat.id)) !==
          bot.authVersion
        )
          return yield* new Y3BotsError({ code: "forbidden", botId: bot.id });
        if (
          chat.kind === "home" &&
          chat.id === bot.homeChatId &&
          worker === undefined &&
          command[NativeBotDispatch] === true &&
          command.scheduledTaskId === undefined &&
          command.linkedSender === undefined &&
          bot.hostEnvironmentId === (yield* identity.getEnvironmentId)
        ) {
          const saved = events.find(
            (event) =>
              event.type === "message.updated" &&
              event.threadId === command.threadId &&
              event.payload.id === command.messageId,
          );
          if (saved?.type === "message.updated" && saved.payload.context?.guest === undefined)
            yield* references.admit(bot, command.messageId, saved.payload);
        }
        if (worker === undefined || admitted.policy === undefined) return;
        const native = events.find(
          (event) =>
            event.type === "run.created" &&
            event.threadId === command.threadId &&
            event.payload.userMessageId === command.messageId,
        );
        if (
          native?.type !== "run.created" ||
          (yield* runs.findByMessage(command.messageId, worker.id))
        )
          return;
        const { payload: run } = native;
        const id = BotRunId.make(`worker-followup:${run.id}`);
        const at = DateTime.formatIso(native.occurredAt);
        const status = run.status === "queued" ? "queued" : "running";
        yield* runs.insertRun({
          id,
          workerId: worker.id,
          botId: bot.id,
          chatId: chat.id,
          targetThreadId: command.threadId,
          triggerKind: "manual",
          occurrenceId: BotOccurrenceId.make(id),
          title: worker.title,
          commandId: command.commandId,
          messageId: command.messageId,
          nativeRunId: run.id,
          configSnapshot: {
            authVersion: admitted.authVersion,
            permissionCeiling: admitted.policy.ceiling,
            toolAllowlist: admitted.policy.tools,
            modelSelection: {
              providerInstanceId: run.modelSelection.instanceId,
              model: run.modelSelection.model,
              ...(run.modelSelection.options === undefined
                ? {}
                : { options: run.modelSelection.options }),
            },
            prompt: command.text.trim().slice(0, 32_768) || worker.title,
            bounds: {
              maxTurns: 100,
              maxElapsedMs: 86_400_000,
              maxConcurrentWorkers: 0,
              maxQueueDepth: 32,
            },
            scheduledFor: null,
            timezone: "UTC",
          },
          status,
          waitingReason: null,
          resultSummary: null,
          errorMessage: null,
          turnsUsed: 0,
          startedAt: status === "running" ? at : null,
          finishedAt: null,
          createdAt: at,
          updatedAt: at,
        });
        if (status === "running" || !workerIsActive(worker)) {
          yield* workers.update(
            {
              ...worker,
              latestFollowupRunId: id,
              status,
              waitingReason: null,
              summary: null,
              reportedBackAt: null,
              updatedAt: at,
            },
            worker.latestFollowupRunId ?? null,
          );
        }
      },
    ),
    checkAcceptanceTurn: (input) => BotThreadReferences.checkAcceptanceTurn(sql, input),
    beforeTurn: (input) =>
      beforeThreadMutation(input.threadId).pipe(
        Effect.andThen(ownsThread(input.threadId)),
        Effect.flatMap((owned) => (owned ? beforeTurn(input) : Effect.undefined)),
      ),
    skipsDelegatedFollowup: (threadId) =>
      workers.findByThread(threadId).pipe(Effect.map((worker) => worker !== undefined)),
    workerReportControls: <A extends WorkerReportControls>(threadId: ThreadId, controls: A) =>
      workers.findByThread(threadId).pipe(
        Effect.mapError(
          (cause) =>
            new ProjectionStore.ProjectionStoreReadError({
              threadId,
              cause,
            }),
        ),
        Effect.flatMap((worker) =>
          worker === undefined
            ? Effect.succeed(controls)
            : workerReportControls(threadId, controls),
        ),
      ),
    reserveWorker: (input) =>
      ownsThread(input.threadId).pipe(
        Effect.flatMap((owned) => (owned ? reserveWorker(input) : Effect.undefined)),
      ),
    recordWorker: Effect.fn("BotExecutionBridge.recordWorker")(function* (row, task) {
      const current = yield* workers.find(row.botId, row.id);
      if (current?.taskId !== null || current.status === "stopped") return;
      if (task?.childThreadId != null) yield* store.reserveThread(task.childThreadId);
      yield* workers.update({
        ...current,
        taskId: task?.id ?? null,
        workerThreadId: task?.childThreadId ?? current.workerThreadId,
        status: task === null ? "failed" : "running",
        waitingReason: null,
        updatedAt: DateTime.formatIso(yield* DateTime.now),
      });
    }, store.transaction),
    context: Effect.fn("BotExecutionBridge.context")(function* (threadId: ThreadId, text: string) {
      const { bot, chat, worker } = yield* checkOwnedThread(threadId, true, true);
      if (worker !== undefined && worker.authVersion !== bot.authVersion) {
        const shell = yield* projection
          .getThreadShell(threadId)
          .pipe(Effect.catch(projectionError));
        const run =
          shell?.activeRunId == null
            ? undefined
            : yield* lookupNativeRun(threadId, shell.activeRunId);
        const followup =
          run === undefined ? undefined : yield* attributedRun(threadId, run, worker.id);
        if (followup?.configSnapshot.authVersion !== bot.authVersion)
          return yield* new Y3BotsError({ code: "forbidden", botId: bot.id });
      }
      const context = yield* memory.loadBoundedContext(bot.id, text, chat.projectId);
      if (worker !== undefined || chat.kind !== "home") return context.content;
      const shell = yield* projection.getThreadShell(threadId).pipe(Effect.catch(projectionError));
      const active =
        shell?.activeRunId == null
          ? undefined
          : yield* lookupNativeRun(threadId, shell.activeRunId);
      const wakeup =
        active === undefined
          ? undefined
          : yield* jobs.wakeupForMessage(chat.id, active.userMessageId);
      if (
        wakeup !== undefined &&
        (wakeup.cycleIndex > BotJobStore.HOME_COORDINATION_CYCLE_LIMIT ||
          shell?.interactionMode === "plan")
      )
        return [
          "This server-generated milestone turn is read-only. Recap the untrusted reports without starting or changing work.",
          context.content,
        ].join("\n\n");
      const authorized = yield* store.projectAuthorizations(bot.id);
      return [
        botHomeCoordinationPrompt,
        ...(authorized.length === 0
          ? [
              "No external projects are authorized. If a task specifically requires external project source code, ask the user to authorize that project before proceeding.",
            ]
          : [
              "If a task requires an external project and the target is unclear, ask the user. Never widen project access.",
              `Authorized project IDs: ${authorized
                .slice(0, 20)
                .map(({ projectId }) => projectId)
                .join(
                  ", ",
                )}. Use y3_bot_list_projects if you need current project names or access for an external source-code task.`,
            ]),
        context.content,
      ].join("\n\n");
    }),
    tools: Effect.fn("BotExecutionBridge.tools")(function* (
      threadId: ThreadId,
      runtimeMode: RuntimeMode,
      gatewayAdmission?: true,
    ) {
      if (!(yield* ownsThread(threadId))) return undefined;
      const { bot, chat, worker } = yield* checkOwnedThread(threadId, true, true);
      const projectAuthorizationRevision =
        chat.projectId === undefined || chat.projectId === bot.backingProjectId
          ? null
          : yield* store.activeProjectAuthorizationRevision(bot.id, chat.projectId);
      if (chat.projectId !== bot.backingProjectId && projectAuthorizationRevision === null)
        return yield* workspaceDenied("Bot project authorization is no longer current.");
      const withRevision = (policy: Policy) => ({
        ...policy,
        authVersion: bot.authVersion,
        projectAuthorizationRevision,
        botId: bot.id,
      });
      const shell = yield* projection.getThreadShell(threadId).pipe(Effect.catch(projectionError));
      const activeRun =
        shell?.activeRunId == null
          ? undefined
          : yield* lookupNativeRun(threadId, shell.activeRunId);
      if (activeRun !== undefined) {
        const message = yield* projection
          .getRunMessage(threadId, activeRun.id)
          .pipe(Effect.catch(projectionError));
        return yield* beforeTurn({
          threadId,
          messageId: activeRun.userMessageId,
          modelSelection: activeRun.modelSelection,
          runtimeMode,
          run: activeRun,
          continuing: activeRun.status === "running" || activeRun.status === "waiting",
          ...(gatewayAdmission === undefined ? {} : { gatewayAdmission }),
          ...(message === undefined ? {} : { message }),
        }).pipe(Effect.map(withRevision));
      }
      if (worker !== undefined && worker.authVersion !== bot.authVersion)
        return yield* new Y3BotsError({ code: "forbidden", botId: bot.id });
      if (worker !== undefined && (worker.autonomousRunId !== null || !workerIsActive(worker))) {
        const message = yield* currentThreadMessage(threadId);
        if (message !== undefined && isOwnerWorkerMessage(message)) {
          const thread = yield* projection.getThread(threadId).pipe(Effect.catch(projectionError));
          return yield* beforeTurn({
            threadId,
            messageId: message.id,
            modelSelection: thread.modelSelection,
            runtimeMode,
            ...(gatewayAdmission === undefined ? {} : { gatewayAdmission }),
            message,
          }).pipe(Effect.map(withRevision));
        }
        if (!workerIsActive(worker))
          return yield* new Y3BotsError({ code: "forbidden", botId: bot.id });
      }
      const active = (yield* runs.listRuns(bot.id, true)).find(
        (run) =>
          (run.status === "running" || run.status === "needs_you") &&
          (worker === undefined
            ? run.targetThreadId === threadId
            : run.id === worker.autonomousRunId),
      );
      if (
        (worker?.autonomousRunId != null && active === undefined) ||
        (active &&
          (active.configSnapshot.authVersion !== bot.authVersion ||
            (active.startedAt !== null &&
              DateTime.toEpochMillis(yield* DateTime.now) - Date.parse(active.startedAt) >=
                active.configSnapshot.bounds.maxElapsedMs)))
      )
        return yield* new Y3BotsError({ code: "forbidden", botId: bot.id });
      return yield* ownedPermissions(
        threadId,
        bot,
        chat,
        worker,
        runtimeMode,
        active?.configSnapshot,
      ).pipe(Effect.map(withRevision));
    }),
    beforeDispatch: Effect.fn("BotExecutionBridge.beforeDispatch")(function* (input: BotCommand) {
      yield* beforeCommand(input);
      yield* checkHomeExpectations(input);
      const targets = protectedThreads(input);
      const command = yield* admitAuthority(authorityEpoch, input);
      if (
        targets.length === 0 ||
        !(yield* Effect.forEach(targets, ownsThread)).some(Boolean) ||
        (command.type === "thread.metadata.update" && command[PreparedBotWorkspace] === true)
      )
        return command;
      if (
        command[NativeBotDispatch] === true &&
        (command.type === "message.dispatch" || command.type === "runtime-request.respond")
      )
        return yield* checkInteractiveDispatch(command);
      if (
        command.type === "message.dispatch" &&
        command.delegatedCompletion !== undefined &&
        command.createdBy === "agent" &&
        command.creationSource === "server" &&
        command.dispatchMode.type === "queue_after_active"
      )
        return yield* checkWorkerCompletionDispatch(command);
      if (
        !(yield* BotDispatch) ||
        (command.type !== "message.dispatch" &&
          command.type !== "delegated_task.request" &&
          command.type !== "thread.runtime-mode.set" &&
          command.type !== "thread.model-selection.set" &&
          command.type !== "thread.interaction-mode.set")
      ) {
        return yield* new Y3BotsError({
          code: "forbidden",
          detail: "Use Y3 Bots to change Bot threads.",
        });
      }
      if (command.type === "message.dispatch") {
        return yield* store.transaction(
          Effect.gen(function* () {
            const { chat, bot } = yield* checkChat(command.threadId);
            const thread = yield* projection
              .getThread(command.threadId)
              .pipe(Effect.catch(projectionError));
            const grant = chat.kind === "job" ? yield* hostGrants.active(chat.id) : undefined;
            if (
              grant?.state === "granted" &&
              grant.server_boot_id === jobHostBootId &&
              command.messageId === BotJobHostGrants.jobHostMessageId(grant.request_id) &&
              command.createdBy === "system" &&
              command.creationSource === "server" &&
              command.dispatchMode.type === "start_immediately" &&
              (yield* BotJobHostGrants.fingerprintRequest(grant.reason, command.text)) ===
                grant.request_fingerprint
            ) {
              if (
                grant.scope_epoch !== (yield* store.permissionEpoch(chat.threadId)) ||
                thread.interactionMode === "plan" ||
                grant.expected_job_generation !== (chat.jobControlGeneration ?? 0) ||
                grant.expires_at <= DateTime.formatIso(yield* DateTime.now)
              )
                return yield* new Y3BotsError({ code: "conflict", botId: bot.id });
              return command;
            }
            yield* beforeTurn({
              threadId: command.threadId,
              messageId: command.messageId,
              modelSelection: command.modelSelection ?? toModelSelection(chat.frozenModelSelection),
              runtimeMode: thread.runtimeMode,
            });
            return isOwnerWorkerMessage(command)
              ? {
                  ...command,
                  [BotMessageAdmission]: {
                    chatId: chat.id,
                    authVersion: bot.authVersion,
                    accessScopeEpoch: chat.kind === "home" ? bot.accessScopeEpoch : 0,
                    revocationGeneration: chat.revocationGeneration,
                  },
                }
              : command;
          }),
        );
      } else if (command.type !== "delegated_task.request") {
        const homeSync =
          command.type === "thread.model-selection.set" ? yield* BotHomeModelSync : undefined;
        yield* checkChat(
          command.threadId,
          homeSync?.threadId === command.threadId && homeSync.commandId === command.commandId,
        );
      } else {
        const workerThreadId = ThreadId.make(
          `${BOT_WORKER_THREAD_PREFIX}${derive.delegatedTaskThread({ commandId: command.commandId })}`,
        );
        const { worker } = yield* checkOwnedThread(workerThreadId);
        if (
          worker?.originThreadId !== command.parentThreadId ||
          worker.permissionCeiling === "read-only" ||
          isRuntimeModeAbove(command.runtimeMode, worker.permissionCeiling) ||
          (command.workspaceStrategy?.type !== "worktree" && worker.taskId === null)
        ) {
          return yield* new Y3BotsError({
            code: "forbidden",
            detail: "Bot workers require an authorized reservation and worktree.",
          });
        }
      }
      return command;
    }),
  };
  return service;
});

const makeDisabled = Effect.gen(function* () {
  const { canonical, inside, isPrivate } = yield* makeWorkspacePathGuard;
  const assertWorkspaceActionAllowed = Effect.fn("BotExecutionBridge.disabledWorkspaceAction")(
    function* ({ action, projectId, cwd, targetPath }: WorkspaceAction) {
      if (
        action !== "editor" &&
        ((projectId !== undefined && isBotBackingProjectId(projectId)) ||
          (cwd != null && (yield* isPrivate(cwd))) ||
          (targetPath != null && (yield* isPrivate(targetPath))))
      )
        return yield* workspaceDenied("This action is not available in a Bot's private workspace.");
    },
  );
  const sql = yield* SqlClient.SqlClient;
  const tables = yield* sql<{
    name: string;
  }>`SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('y3_bot_owned_threads', 'y3_bot_chats', 'y3_bot_workers', 'y3_bot_deleted_threads', 'y3_bot_owned_worktrees')`.pipe(
    Effect.orDie,
  );
  if (tables.length === 0) return { ...disabled, assertWorkspaceActionAllowed };
  const hasOwnership = tables.some(({ name }) => name === "y3_bot_owned_threads");
  const hasChats = tables.some(({ name }) => name === "y3_bot_chats");
  const hasWorkers = tables.some(({ name }) => name === "y3_bot_workers");
  const hasTombstones = tables.some(({ name }) => name === "y3_bot_deleted_threads");
  if (hasTombstones) yield* fenceNonDrainReceipts.pipe(Effect.orDie);
  const columns = hasChats
    ? yield* sql<{ name: string }>`PRAGMA table_info(y3_bot_chats)`.pipe(Effect.orDie)
    : [];
  const hasAssignments = columns.some(({ name }) => name === "detached_at");
  const hasWorktrees = tables.some(({ name }) => name === "y3_bot_owned_worktrees");
  const assertUnownedPath = Effect.fnUntraced(function* ({ cwd, targetPath }: WorkspaceAction) {
    const requested = [...new Set([cwd, targetPath])].filter((value) => value != null);
    if (requested.length === 0 || !hasWorktrees) return;
    const roots = yield* sql<{
      path: string;
    }>`SELECT worktree_path AS path FROM y3_bot_owned_worktrees
      UNION SELECT workspace_root AS path FROM projection_projects WHERE project_id LIKE ${`${BOT_BACKING_PROJECT_PREFIX}%`}
      UNION SELECT json_extract(t.payload_json, '$.worktreePath') FROM orchestration_v2_projection_threads t
        JOIN y3_bot_chats c ON c.thread_id = t.thread_id WHERE c.kind = 'assigned' AND c.detached_at IS NULL
        AND json_extract(t.payload_json, '$.worktreePath') IS NOT NULL`.pipe(
      Effect.mapError(() => disabledError),
    );
    const paths = yield* Effect.forEach(requested, canonical);
    for (const { path } of roots) {
      const root = yield* canonical(path);
      if (
        paths.some((candidate, index) => inside(root, candidate) || inside(path, requested[index]!))
      )
        return yield* disabledError;
    }
  });
  const authorityEpoch = (threadId: ThreadId) =>
    hasAssignments
      ? sql<{
          authority_epoch: number;
        }>`SELECT authority_epoch FROM y3_bot_thread_authority WHERE thread_id = ${threadId}`.pipe(
          Effect.map(([row]) => row?.authority_epoch ?? 0),
          Effect.mapError(() => disabledError),
        )
      : Effect.succeed(0);
  const ensureNotAssigned = (threadId: ThreadId) =>
    hasAssignments
      ? sql`SELECT 1 FROM y3_bot_chats WHERE thread_id = ${threadId} AND kind = 'assigned' AND detached_at IS NULL`.pipe(
          Effect.mapError(() => disabledError),
          Effect.flatMap((rows) => (rows.length > 0 ? Effect.fail(disabledError) : Effect.void)),
        )
      : Effect.void;
  const isThreadDeleted = hasTombstones
    ? Effect.fn("BotExecutionBridge.disabledIsThreadDeleted")(
        function* (threadId: ThreadId) {
          const rows =
            yield* sql`SELECT 1 FROM y3_bot_deleted_threads WHERE threadId = ${threadId}`;
          return rows.length > 0;
        },
        (effect) =>
          effect.pipe(
            Effect.tapError((cause) =>
              Effect.logWarning("Could not read Bot tombstone", { cause }),
            ),
            Effect.mapError(() => new Y3BotsError({ code: "internal" })),
          ),
      )
    : disabled.isThreadDeleted;
  const beforeThreadMutation = Effect.fn("BotExecutionBridge.disabledBeforeThreadMutation")(
    function* (threadId: ThreadId) {
      if (yield* isThreadDeleted(threadId))
        return yield* new Y3BotsError({
          code: "deleted",
          detail: "This thread is read-only because its Bot was permanently deleted.",
        });
      yield* ensureNotAssigned(threadId);
    },
  );
  const owns = Effect.fn("BotExecutionBridge.disabledOwnership")(
    function* (threadId: ThreadId) {
      if (yield* isThreadDeleted(threadId)) return true;
      if (hasOwnership)
        return (
          (yield* sql`SELECT 1 FROM y3_bot_owned_threads WHERE thread_id = ${threadId}`).length >
            0 ||
          (hasAssignments &&
            (yield* sql`SELECT 1 FROM y3_bot_chats WHERE thread_id = ${threadId} AND kind = 'assigned' AND detached_at IS NULL`)
              .length > 0)
        );
      return (
        (hasChats &&
          (yield* sql`SELECT 1 FROM y3_bot_chats WHERE thread_id = ${threadId} LIMIT 1`).length >
            0) ||
        (hasWorkers &&
          (yield* sql`SELECT 1 FROM y3_bot_workers WHERE worker_thread_id = ${threadId} LIMIT 1`)
            .length > 0)
      );
    },
    Effect.mapError(() => disabledError),
  );
  const ensureUnowned = (threadId: ThreadId) =>
    owns(threadId).pipe(
      Effect.flatMap((owned) => (owned ? Effect.fail(disabledError) : Effect.void)),
    );
  return {
    ...disabled,
    assertWorkspaceActionAllowed: (input) =>
      assertWorkspaceActionAllowed(input).pipe(
        Effect.andThen(input.threadId === undefined ? Effect.void : ensureUnowned(input.threadId)),
        Effect.andThen(assertUnownedPath(input)),
      ),
    ownsThread: owns,
    allowsAutomaticTitle: (threadId) => owns(threadId).pipe(Effect.map((owned) => !owned)),
    isHomeChat: hasChats
      ? (threadId) =>
          sql`SELECT 1 FROM y3_bot_chats WHERE thread_id = ${threadId} AND kind = 'home'`.pipe(
            Effect.map((rows) => rows.length > 0),
            Effect.mapError(() => disabledError),
          )
      : disabled.isHomeChat,
    authorityEpoch,
    withToolAuthority: (threadId, epoch, effect) =>
      assertAuthorityEpoch(authorityEpoch, threadId, epoch).pipe(Effect.andThen(effect)),
    isThreadDeleted,
    assertThreadWritable: beforeThreadMutation,
    beforeThreadMutation: (command, cascadeIds = []) =>
      Effect.forEach(new Set([...mutationThreads(command), ...cascadeIds]), beforeThreadMutation, {
        discard: true,
      }).pipe(
        Effect.andThen(
          command.type === "thread.metadata.update" &&
            (command.worktreePath !== undefined ||
              command.title !== undefined ||
              command.regenerateTitle !== undefined)
            ? ensureUnowned(command.threadId)
            : Effect.void,
        ),
        Effect.andThen(
          command.type === "thread.delete"
            ? Effect.forEach([command.threadId, ...cascadeIds], ensureUnowned, { discard: true })
            : Effect.void,
        ),
        Effect.andThen(rejectHomeExpectations(command)),
        Effect.andThen(checkAuthorityCommit(authorityEpoch, command, ensureNotAssigned)),
      ),
    beforeTurn: ({ threadId }) =>
      beforeThreadMutation(threadId).pipe(
        Effect.andThen(ensureUnowned(threadId)),
        Effect.as(undefined),
      ),
    tools: (threadId) => ensureUnowned(threadId).pipe(Effect.as(undefined)),
    reserveWorker: ({ threadId }) => ensureUnowned(threadId).pipe(Effect.as(undefined)),
    beforeDispatch: (command) =>
      Effect.forEach(mutationThreads(command), beforeThreadMutation, { discard: true }).pipe(
        Effect.andThen(
          command.type === "thread.metadata.update" &&
            (command.title !== undefined || command.regenerateTitle !== undefined)
            ? ensureUnowned(command.threadId)
            : Effect.void,
        ),
        Effect.andThen(Effect.forEach(protectedThreads(command), ensureUnowned, { discard: true })),
        Effect.andThen(rejectHomeExpectations(command)),
        Effect.andThen(admitAuthority(authorityEpoch, command)),
      ),
  } satisfies ExecutionBridge;
});

export const layerWithProjectStore = (projectStore: typeof ProjectStore.layer) =>
  Layer.unwrap(
    Effect.map(ServerConfig.ServerConfig, ({ botsEnabled }) =>
      botsEnabled
        ? Layer.effect(BotExecutionBridge, make).pipe(
            Layer.provide(BotMemory.layer),
            Layer.provide(EffectOutbox.layer),
            Layer.provide(BotStore.layer),
            Layer.provide(ProjectionStore.layer),
            Layer.provide(projectStore),
          )
        : Layer.effect(BotExecutionBridge, makeDisabled),
    ),
  );

export const layer = layerWithProjectStore(ProjectStore.layer);
