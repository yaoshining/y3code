import {
  BOT_BACKING_PROJECT_PREFIX,
  BotChatId,
  CommandId,
  ProjectId,
  ThreadId,
  Y3BotsError,
  type BotModelSelection,
  type BotPermissionCeiling,
  type BotRecord,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as ThreadLaunchService from "../orchestration-v2/ThreadLaunchService.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import {
  BOT_THREAD_PREFIX,
  BotDispatch,
  BotExecutionBridge,
  toModelSelection,
} from "./BotExecutionBridge.ts";
import { BotStore, type StoredBotChat } from "./BotStore.ts";

export class BotSessions extends Context.Service<
  BotSessions,
  {
    readonly isModelAvailable: (model: BotModelSelection) => Effect.Effect<boolean>;
    readonly resolveProject: (input: {
      readonly projectId?: ProjectId;
      readonly workspace: string;
      readonly name: string;
    }) => Effect.Effect<ProjectId, Y3BotsError>;
    readonly launch: (input: {
      readonly bot: BotRecord;
      readonly title: string;
      readonly kind: "home" | "job";
      readonly projectId?: ProjectId;
      readonly modelSelection?: BotModelSelection;
      readonly permissionCeiling?: BotPermissionCeiling;
    }) => Effect.Effect<StoredBotChat, Y3BotsError>;
  }
>()("t3/y3-bots/BotSessions") {}

const make = Effect.gen(function* () {
  const providers = yield* ProviderRegistry.ProviderRegistry;
  const projects = yield* ProjectService.ProjectService;
  const launch = yield* ThreadLaunchService.ThreadLaunchService;
  const random = yield* SecureRandom.SecureRandom;
  const execution = yield* BotExecutionBridge;
  const store = yield* BotStore;
  const isModelAvailable = Effect.fn("BotSessions.isModelAvailable")(function* (
    model: BotModelSelection,
  ) {
    const entries = yield* providers.getProviders;
    return entries.some(
      (entry) =>
        entry.instanceId === model.providerInstanceId &&
        entry.enabled &&
        entry.installed &&
        entry.status !== "error" &&
        entry.models.some(({ slug }) => slug === model.model),
    );
  });
  const unavailable = Effect.fn("BotSessions.unavailable")(() =>
    Effect.fail(new Y3BotsError({ code: "unavailable" })),
  );
  return BotSessions.of({
    isModelAvailable,
    resolveProject: Effect.fn("BotSessions.resolveProject")(function* (input) {
      if (input.projectId !== undefined) {
        const project = yield* projects.getById(input.projectId).pipe(Effect.catch(unavailable));
        if (Option.isNone(project)) return yield* new Y3BotsError({ code: "not_found" });
        return project.value.id;
      }
      const project = yield* projects
        .create({
          projectId: ProjectId.make(`${BOT_BACKING_PROJECT_PREFIX}${yield* random.uuidV4()}`),
          commandId: CommandId.make(yield* random.uuidV4()),
          title: input.name,
          workspaceRoot: input.workspace,
        })
        .pipe(Effect.catch(unavailable));
      return project.id;
    }),
    launch: Effect.fn("BotSessions.launch")(function* ({
      bot,
      title,
      kind,
      projectId: targetProjectId,
      modelSelection = bot.defaultModelSelection,
      permissionCeiling: ceiling = bot.permissionCeiling,
    }) {
      const projectId = targetProjectId ?? bot.projectId ?? bot.backingProjectId;
      if (projectId === undefined)
        return yield* new Y3BotsError({ code: "unavailable", botId: bot.id });
      const project = yield* projects.getById(projectId).pipe(Effect.catch(unavailable));
      if (Option.isNone(project))
        return yield* new Y3BotsError({ code: "not_found", botId: bot.id });
      const policy = yield* execution.permissions({
        bot,
        projectId,
        ceiling,
        runtimeMode: ceiling === "read-only" ? "approval-required" : ceiling,
      });
      yield* execution.requireCapability({
        model: toModelSelection(modelSelection),
        ceiling: policy.ceiling,
        requestedCeiling: ceiling,
        mcpServers: policy.tools.mcpServers,
        botId: bot.id,
      });
      const threadId = ThreadId.make(`${BOT_THREAD_PREFIX}${yield* random.uuidV4()}`);
      yield* store.reserveThread(threadId);
      const createdAt = DateTime.formatIso(yield* DateTime.now);
      yield* launch
        .launch({
          commandId: CommandId.make(yield* random.uuidV4()),
          threadId,
          projectId,
          title,
          modelSelection: toModelSelection(modelSelection),
          runtimeMode: policy.runtimeMode,
          interactionMode: policy.readOnly ? "plan" : "default",
          workspaceStrategy: { type: "root" },
          createdBy: "user",
          creationSource: "server",
        })
        .pipe(Effect.provideService(BotDispatch, true), Effect.catch(unavailable));
      return {
        id: kind === "home" ? bot.homeChatId : BotChatId.make(yield* random.uuidV4()),
        botId: bot.id,
        kind,
        title,
        threadId,
        projectId,
        workspaceLabel: project.value.title,
        frozenModelSelection: modelSelection,
        permissionCeiling: policy.ceiling,
        status: "active",
        createdAt,
        updatedAt: createdAt,
        archivedAt: null,
        lastReadAt: null,
        revocationGeneration: 0,
      };
    }),
  });
});

export const layer = Layer.effect(BotSessions, make);
