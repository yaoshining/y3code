import {
  BOT_BACKING_PROJECT_PREFIX,
  BotChatId,
  Y3BotsError,
  type BotModelSelection,
  type BotPermissionCeiling,
  type BotRecord,
} from "@t3tools/contracts/y3Bots";
import { CommandId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ThreadLaunchService from "../orchestration-v2/ThreadLaunchService.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import {
  BOT_THREAD_PREFIX,
  BotDispatch,
  BotExecutionBridge,
  BotThreadLaunch,
  toModelSelection,
} from "./BotExecutionBridge.ts";
import { BotStore, type StoredBotChat } from "./BotStore.ts";

export class BotSessions extends Context.Service<
  BotSessions,
  {
    readonly isModelAvailable: (model: BotModelSelection) => Effect.Effect<boolean>;
    readonly requireExternalProject: (projectId: ProjectId) => Effect.Effect<void, Y3BotsError>;
    readonly resolveProject: (input: {
      readonly botId: BotRecord["id"];
      readonly workspace: string;
      readonly name: string;
    }) => Effect.Effect<ProjectId, Y3BotsError>;
    readonly launch: (
      input: {
        readonly bot: BotRecord;
        readonly modelSelection?: BotModelSelection;
        readonly permissionCeiling?: BotPermissionCeiling;
      } & (
        | {
            readonly kind: "home";
            readonly title: string;
            readonly existingHome?: true;
            readonly projectId?: never;
            readonly jobChatId?: never;
          }
        | {
            readonly kind: "job";
            readonly title?: string;
            readonly projectId?: ProjectId;
            readonly jobChatId?: BotChatId;
            readonly existingHome?: never;
          }
      ),
    ) => Effect.Effect<StoredBotChat, Y3BotsError>;
  }
>()("t3/y3-bots/BotSessions") {}

const make = Effect.gen(function* () {
  const providers = yield* ProviderRegistry.ProviderRegistry;
  const projects = yield* ProjectService.ProjectService;
  const launch = yield* ThreadLaunchService.ThreadLaunchService;
  const orchestrator = yield* Orchestrator.OrchestratorV2;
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
    requireExternalProject: Effect.fn("BotSessions.requireExternalProject")(function* (projectId) {
      if (projectId.startsWith(BOT_BACKING_PROJECT_PREFIX))
        return yield* new Y3BotsError({ code: "forbidden" });
      const project = yield* projects.getById(projectId).pipe(Effect.catch(unavailable));
      if (Option.isNone(project) || project.value.archivedAt !== null)
        return yield* new Y3BotsError({ code: "not_found" });
      yield* execution.assertWorkspaceActionAllowed({
        action: "scripts",
        projectId,
        cwd: project.value.workspaceRoot,
      });
    }),
    resolveProject: Effect.fn("BotSessions.resolveProject")(function* (input) {
      const projectId = ProjectId.make(`${BOT_BACKING_PROJECT_PREFIX}${input.botId}`);
      const existing = yield* projects.getById(projectId).pipe(Effect.catch(unavailable));
      if (Option.isSome(existing)) {
        if (existing.value.workspaceRoot !== input.workspace || existing.value.archivedAt !== null)
          return yield* new Y3BotsError({ code: "conflict", botId: input.botId });
        return projectId;
      }
      const project = yield* projects
        .create({
          projectId,
          commandId: CommandId.make(`y3-bot-home-project:${input.botId}`),
          title: input.name,
          workspaceRoot: input.workspace,
        })
        .pipe(Effect.catch(unavailable));
      return project.id;
    }),
    launch: Effect.fn("BotSessions.launch")(function* ({
      bot,
      title: requestedTitle,
      kind,
      projectId: targetProjectId,
      jobChatId,
      modelSelection = bot.defaultModelSelection,
      permissionCeiling: ceiling = bot.permissionCeiling,
      existingHome,
    }) {
      const title = requestedTitle ?? "New thread";
      const projectId =
        kind === "home" ? bot.backingProjectId : (targetProjectId ?? bot.backingProjectId);
      if (projectId === undefined)
        return yield* new Y3BotsError({ code: "unavailable", botId: bot.id });
      const project = yield* projects.getById(projectId).pipe(Effect.catch(unavailable));
      if (Option.isNone(project) || project.value.archivedAt !== null)
        return yield* new Y3BotsError({ code: "not_found", botId: bot.id });
      if (
        projectId !== bot.backingProjectId &&
        (projectId.startsWith(BOT_BACKING_PROJECT_PREFIX) ||
          !(yield* store.isProjectAuthorized(bot.id, projectId)))
      )
        return yield* new Y3BotsError({
          code: "forbidden",
          botId: bot.id,
          authorizationReason: "project_not_authorized",
        });
      const policy = yield* execution.permissions({
        bot,
        projectId,
        ceiling,
        runtimeMode: ceiling === "read-only" ? "approval-required" : ceiling,
      });
      if (!existingHome)
        yield* execution.requireCapability({
          model: toModelSelection(modelSelection),
          ceiling: policy.ceiling,
          requestedCeiling: ceiling,
          mcpServers: policy.tools.mcpServers,
          botId: bot.id,
        });
      const threadId = ThreadId.make(
        `${BOT_THREAD_PREFIX}${kind === "home" ? bot.homeChatId : (jobChatId ?? (yield* random.uuidV4()))}`,
      );
      const createdAt = DateTime.formatIso(yield* DateTime.now);
      const thread = {
        commandId: CommandId.make(
          kind === "home"
            ? `y3-bot-home-thread:${bot.homeChatId}`
            : jobChatId === undefined
              ? yield* random.uuidV4()
              : `y3-bot-job-thread:${jobChatId}`,
        ),
        threadId,
        projectId,
        title,
        titleRenamed: requestedTitle !== undefined,
        modelSelection: toModelSelection(modelSelection),
        runtimeMode: policy.runtimeMode,
        interactionMode: policy.readOnly ? "plan" : "default",
        createdBy: "user",
        creationSource: "server",
      } as const;
      const conflict = new Y3BotsError({ code: "conflict", botId: bot.id });
      const hasProvenance = store.hasThreadLaunch(threadId, bot.id, thread.commandId);
      const existing = yield* orchestrator.getThreadShell(threadId).pipe(Effect.catch(unavailable));
      if (existing !== null && (existing.projectId !== projectId || !(yield* hasProvenance)))
        return yield* conflict;
      const provenance = {
        threadId,
        commandId: thread.commandId,
        record: store.recordThreadLaunch(threadId, bot.id, thread.commandId).pipe(
          Effect.andThen(hasProvenance),
          Effect.flatMap((owned) => (owned ? Effect.void : Effect.fail(conflict))),
        ),
      };
      // Legacy Home creation records metadata even if its configured provider is disabled.
      const create = existingHome
        ? orchestrator
            .dispatch({
              ...thread,
              type: "thread.create",
              branch: null,
              worktreePath: null,
            })
            .pipe(Effect.catch(unavailable), Effect.asVoid)
        : launch
            .launch({ ...thread, workspaceStrategy: { type: "root" } })
            .pipe(
              Effect.provideService(BotDispatch, true),
              Effect.catch(unavailable),
              Effect.asVoid,
            );
      yield* create.pipe(Effect.provideService(BotThreadLaunch, provenance));
      const shell = yield* orchestrator.getThreadShell(threadId).pipe(Effect.catch(unavailable));
      if (shell?.projectId !== projectId || !(yield* hasProvenance)) return yield* conflict;
      return {
        id:
          kind === "home" ? bot.homeChatId : (jobChatId ?? BotChatId.make(yield* random.uuidV4())),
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
